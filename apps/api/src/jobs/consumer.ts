import type { Env, JobMessage } from '../types';
import { claimJob, markJobFailure, markJobSuccess } from '../repositories/jobs';
import { cleanupLoginAttempts, deleteExpiredSessions } from '../repositories/users';
import { cleanupJobs } from '../repositories/jobs';
import { processParseJob } from '../services/parse-service';
import { processEnrichJob } from '../services/enrich-service';
import { processIndexJob } from '../services/index-service';
import { processS3ScanJob } from '../services/storage-service';
import { processOrganizeJob } from '../services/storage-organize-service';

const DAY = 24 * 60 * 60 * 1000;

export async function runCleanup(env: Env): Promise<void> {
  const now = Date.now();
  await deleteExpiredSessions(env.DB);
  await cleanupLoginAttempts(env.DB, now - 30 * DAY);
  await cleanupJobs(env.DB, now - 30 * DAY);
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
    default:
      throw new Error(`未知任务类型 ${String(message.type)}`);
  }
}

export async function handleQueue(batch: MessageBatch<JobMessage>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const body = message.body;
    if (!body?.jobId) {
      message.ack();
      continue;
    }
    const job = await claimJob(env.DB, body.jobId);
    if (!job) {
      // 已成功 / 已在执行 / 超过最大重试次数：直接确认，避免重复消费
      message.ack();
      continue;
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
}
