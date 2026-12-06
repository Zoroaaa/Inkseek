import type { Env, JobMessage, JobType } from '../types';
import { claimJob, heartbeatJob, jobHealth, markJobDead, markJobFailure, markJobSuccess, recoverStaleJobs, retryJob, type JobRow } from '../repositories/jobs';
import { cleanupLoginAttempts, deleteExpiredSessions } from '../repositories/users';
import { cleanupJobs } from '../repositories/jobs';
import { getSettings, settingNumber } from '../repositories/settings';
import { getBookRow, updateBookRow } from '../repositories/books';
import { getImportByBookId, updateImportItem } from '../repositories/imports';
import { processParseJob } from '../services/parse-service';
import { processEnrichJob } from '../services/enrich-service';
import { processIndexJob } from '../services/index-service';
import { processS3ScanJob } from '../services/storage-service';
import { processOrganizeJob, processStorageCleanupJob } from '../services/storage-organize-service';
import {
  processStorageInventoryJob,
  processStorageOrphanCleanupJob
} from '../services/storage-inventory-service';
import { isAuditGroup, processAuditJob, processAuditGroupMerge } from '../services/ai-audit-service';
import { runBatchAction } from '../services/publish-service';

const DAY = 24 * 60 * 60 * 1000;
/** 单个任务最多执行 12 分钟，早于 Queue 消费者 15 分钟墙钟限制，让状态能正常回写。 */
const JOB_TIMEOUT_MS = 12 * 60 * 1000;

function jobBookId(job: JobRow): string | undefined {
  try {
    const payload = JSON.parse(job.payload) as { bookId?: unknown };
    return typeof payload.bookId === 'string' ? payload.bookId : undefined;
  } catch {
    return undefined;
  }
}

/** 任务最终失败后把书籍状态从中间态释放出来，避免一直停在「整理中/解析中」。 */
async function reconcileFailedJob(env: Env, type: string, bookId?: string): Promise<void> {
  if (!bookId) return;
  const book = await getBookRow(env.DB, bookId);
  if (!book || book.merged_into || book.status === 'archived') return;
  if (type === 'enrich' && book.status === 'enriching') {
    await updateBookRow(env.DB, book.id, { status: 'pending_review', updated_at: Date.now() });
    return;
  }
  if (type === 'parse' && (book.status === 'imported' || book.status === 'parsing')) {
    await updateBookRow(env.DB, book.id, { status: 'failed', updated_at: Date.now() });
    const item = await getImportByBookId(env.DB, book.id);
    if (item) await updateImportItem(env.DB, item.id, { status: 'failed', error: '解析任务多次执行失败' });
  }
}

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

/** 任务超过该时间没有心跳就判定为僵死；后台可配置，默认 10 分钟。 */
async function staleMinutes(env: Env): Promise<number> {
  const settings = await getSettings(env.DB);
  return Math.max(10, Math.min(120, Math.round(settingNumber(settings, 'job_stale_minutes', 10))));
}

export async function staleBeforeNow(env: Env, now = Date.now()): Promise<number> {
  return now - (await staleMinutes(env)) * 60_000;
}

/** 一键重试已放弃任务：重置次数并重新投递，每次最多处理一批。 */
export async function retryDeadJobs(env: Env, limit = 200): Promise<{ retried: number; failed: number }> {
  const rows = await env.DB.prepare(
    "SELECT * FROM jobs WHERE status = 'dead' ORDER BY updated_at ASC LIMIT ?"
  )
    .bind(limit)
    .all<JobRow>();
  let retried = 0;
  let failed = 0;
  for (const job of rows.results) {
    try {
      await retryJob(env.DB, job.id);
      const payload = JSON.parse(job.payload) as Record<string, unknown>;
      await env.JOBS.send({ jobId: job.id, type: job.type as JobType, ...payload } as JobMessage);
      retried += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      await markJobDead(env.DB, job.id, `重新入队失败：${message}`).catch(() => undefined);
      failed += 1;
    }
  }
  return { retried, failed };
}

/** 回收 Worker 崩溃后卡在 running 的任务：未达上限的重新入队，已达上限的转 dead。 */
export async function recoverStale(env: Env, staleBefore?: number): Promise<RecoverStaleResult> {
  const before = staleBefore ?? (await staleBeforeNow(env));
  const { requeue, dead, deadJobs } = await recoverStaleJobs(env.DB, before);
  let requeued = 0;
  let discarded = dead;
  for (const job of deadJobs) {
    await reconcileFailedJob(env, job.type, jobBookId(job)).catch(() => undefined);
  }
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

  // 回收 Worker 崩溃后卡在 running 的任务（心跳超过配置时间未刷新），并把可重试的重新投递回队列
  const staleBefore = await staleBeforeNow(env, now);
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
    case 'storage_cleanup': {
      const afterId = typeof message.options?.afterId === 'string' ? message.options.afterId : '';
      await processStorageCleanupJob(env, afterId);
      return;
    }
    case 'storage_inventory':
      await processStorageInventoryJob(env);
      return;
    case 'storage_orphan_cleanup':
      await processStorageOrphanCleanupJob(env);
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
    case 'ai_audit_merge': {
      const group = typeof message.options?.group === 'string' ? message.options.group : '';
      if (!isAuditGroup(group)) throw new Error('ai_audit_merge 缺少有效的 group');
      await processAuditGroupMerge(env, group);
      return;
    }
    case 'data_issue_rerun': {
      const rawIds = message.options?.ids;
      const ids = Array.isArray(rawIds) ? rawIds.filter((id): id is string => typeof id === 'string') : [];
      if (!ids.length) throw new Error('data_issue_rerun 缺少 ids');
      const action = message.options?.action === 're-parse' ? 're-parse' : 're-enrich';
      await runBatchAction(env, ids, action);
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
  ai_audit: 1,
  ai_audit_merge: 1,
  storage_cleanup: 1,
  storage_inventory: 1,
  storage_orphan_cleanup: 1,
  data_issue_rerun: 1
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
  // 长任务每分钟续租一次，避免超过 10 分钟后被误判为僵死任务
  const heartbeat = setInterval(() => {
    heartbeatJob(env.DB, body.jobId).catch(() => undefined);
  }, 60_000);
  // 先于平台 15 分钟墙钟限制主动中止，保证任务状态能写回并进入重试
  const executionTimeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error('任务执行超过 12 分钟，已中止')), JOB_TIMEOUT_MS);
  });
  try {
    await Promise.race([execute(env, body), executionTimeout]);
    await markJobSuccess(env.DB, body.jobId);
    message.ack();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error('[inkseek] job failed', { jobId: body.jobId, type: body.type, reason });
    const retry = await markJobFailure(env.DB, body.jobId, reason);
    if (retry) {
      message.retry({ delaySeconds: 20 });
    } else {
      await reconcileFailedJob(env, body.type, body.bookId).catch(() => undefined);
      message.ack();
    }
  } finally {
    clearInterval(heartbeat);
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
