import type { Env, JobMessage, JobType } from '../types';
import { claimJob, jobHealth, markJobDead, markJobFailure, markJobSuccess, recoverStaleJobs, JOB_LEASE_MS } from '../repositories/jobs';
import { cleanupLoginAttempts, deleteExpiredSessions } from '../repositories/users';
import { cleanupJobs } from '../repositories/jobs';
import { getSettings } from '../repositories/settings';
import { processParseJob } from '../services/parse-service';
import { processEnrichJob } from '../services/enrich-service';
import { processIndexJob } from '../services/index-service';
import { processS3ScanJob } from '../services/storage-service';
import { processOrganizeJob } from '../services/storage-organize-service';
import { processAuditJob } from '../services/ai-audit-service';

const DAY = 24 * 60 * 60 * 1000;

/** 可选的告警 Webhook：仅在存在僵死/死信任务时发送。 */
async function notifyJobAlert(env: Env, health: { queued: number; running: number; stale: number; dead: number }): Promise<void> {
  const settings = await getSettings(env.DB, true);
  const url = settings.alert_webhook_url;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'job_health', at: Date.now(), health }),
      signal: AbortSignal.timeout(5000)
    });
  } catch (error) {
    console.warn('[inkseek] alert webhook failed', error instanceof Error ? error.message : error);
  }
}

export interface RecoverStaleResult {
  requeued: number;
  dead: number;
}

/** 回收 Worker 崩溃后卡在 running 的任务：未达上限的重新入队，已达上限的转 dead。 */
export async function recoverStale(
  env: Env,
  staleBefore = Date.now() - JOB_LEASE_MS * 2
): Promise<RecoverStaleResult> {
  const { requeue, dead } = await recoverStaleJobs(env.DB, staleBefore);
  let requeued = 0;
  let discarded = dead;
  for (const job of requeue) {
    try {
      const payload = JSON.parse(job.payload) as Record<string, unknown>;
      await env.JOBS.send({ jobId: job.id, type: job.type as JobType, ...payload } as JobMessage);
      requeued += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      console.warn('[inkseek] requeue stale job failed', job.id, message);
      await markJobDead(env.DB, job.id, `重新入队失败：${message}`);
      discarded += 1;
    }
  }
  return { requeued, dead: discarded };
}

export async function runCleanup(env: Env): Promise<void> {
  const now = Date.now();
  await deleteExpiredSessions(env.DB);
  await cleanupLoginAttempts(env.DB, now - 30 * DAY);
  await cleanupJobs(env.DB, now - 30 * DAY);
  await env.DB.prepare('DELETE FROM open_api_rate_limits WHERE created_at < ?').bind(now - 2 * 60 * 60 * 1000).run();
  // 回收 isolate 崩溃后残留的节流槽位（单本书处理不可能超过 30 分钟）
  await env.DB
    .prepare('UPDATE external_throttle SET inflight = 0, updated_at = ? WHERE updated_at < ?')
    .bind(now, now - 30 * 60 * 1000)
    .run();

  // 回收 Worker 崩溃后卡在 running 的任务，并把可重试的重新投递回队列
  const staleBefore = now - JOB_LEASE_MS * 2;
  const recovered = await recoverStale(env, staleBefore);

  const health = await jobHealth(env.DB, staleBefore);
  if (recovered.requeued || health.stale || health.dead) await notifyJobAlert(env, health);
}

async function execute(env: Env, message: JobMessage): Promise<void> {
  switch (message.type) {
    case 'parse':
      if (!message.bookId) throw new Error('parse 缺少 bookId');
      await processParseJob(env, message.bookId);
      return;
    case 'enrich':
      if (!message.bookId) throw new Error('enrich 缺少 bookId');
      await processEnrichJob(env, message.bookId, message.options || {});
      return;
    case 'index':
      await processIndexJob(env, { bookId: message.bookId, options: message.options });
      return;
    case 's3_scan':
      if (!message.sourceId) throw new Error('s3_scan 缺少 sourceId');
      await processS3ScanJob(env, message.sourceId, message.cursor || null);
      return;
    case 'organize':
      await processOrganizeJob(env, { bookId: message.bookId, options: message.options });
      return;
    case 'cleanup':
      await runCleanup(env);
      return;
    case 'ai_audit': {
      const runId = typeof message.options?.runId === 'string' ? message.options.runId : '';
      if (!runId) throw new Error('ai_audit 缺少 runId');
      const cursor = typeof message.options?.cursor === 'string' ? message.options.cursor : '';
      await processAuditJob(env, runId, cursor);
      return;
    }
    default:
      throw new Error(`未知任务类型 ${String(message.type)}`);
  }
}

/** 同一批内按任务类型分组并行：解析吃 CPU、补全吃外部 IO，限制各自的并行度。 */
const PARALLEL: Partial<Record<JobType, number>> = {
  parse: 3,
  enrich: 5,
  index: 3,
  s3_scan: 1,
  organize: 2,
  cleanup: 1,
  ai_audit: 1
};

async function processOne(env: Env, message: { body: JobMessage; ack: () => void; retry: (options?: { delaySeconds?: number }) => void }): Promise<void> {
  const body = message.body;
  if (!body?.jobId) {
    message.ack();
    return;
  }
  const job = await claimJob(env.DB, body.jobId);
  if (!job) {
    // 已成功 / 已在执行 / 超过最大重试次数：直接确认，避免重复消费
    message.ack();
    return;
  }
  try {
    await execute(env, body);
    await markJobSuccess(env.DB, body.jobId);
    message.ack();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error('[inkseek] job failed', { jobId: body.jobId, type: body.type, reason });
    const retry = await markJobFailure(env.DB, body.jobId, reason);
    if (retry) message.retry({ delaySeconds: 20 });
    else message.ack();
  }
}

async function runPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      if (item === undefined) return;
      try {
        await fn(item);
      } catch (error) {
        console.error('[inkseek] queue worker error', error instanceof Error ? error.message : error);
      }
    }
  });
  await Promise.all(workers);
}

export async function handleQueue(batch: MessageBatch<JobMessage>, env: Env): Promise<void> {
  const groups = new Map<string, Array<(typeof batch.messages)[number]>>();
  for (const message of batch.messages) {
    const type = message.body?.type || 'unknown';
    const list = groups.get(type);
    if (list) list.push(message);
    else groups.set(type, [message]);
  }

  await Promise.all(
    [...groups.entries()].map(([type, messages]) =>
      runPool(messages, PARALLEL[type as JobType] ?? 2, message => processOne(env, message))
    )
  );
}
