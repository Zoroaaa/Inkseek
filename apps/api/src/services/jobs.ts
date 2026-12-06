import type { Env, JobMessage, JobType } from '../types';
import { createJob, markJobDead } from '../repositories/jobs';

export async function enqueueJob(
  env: Env,
  type: JobType,
  payload: Omit<JobMessage, 'jobId' | 'type'> = {},
  runAt: number | null = null
): Promise<string> {
  const jobId = await createJob(env.DB, type, payload as Record<string, unknown>, runAt);
  try {
    await env.JOBS.send({ jobId, type, ...payload });
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误';
    // 消息没有进队列就不会有人消费，直接标记为 dead，避免任务永久停在 queued
    await markJobDead(env.DB, jobId, `入队失败：${message}`);
    throw error;
  }
  return jobId;
}

export function enqueueParse(env: Env, bookId: string): Promise<string> {
  return enqueueJob(env, 'parse', { bookId });
}

export function enqueueEnrich(env: Env, bookId: string, options?: Record<string, unknown>): Promise<string> {
  return enqueueJob(env, 'enrich', { bookId, options });
}

export function enqueueIndex(env: Env, bookId: string): Promise<string> {
  return enqueueJob(env, 'index', { bookId });
}

export function enqueueScan(env: Env, sourceId: string, cursor?: string | null): Promise<string> {
  return enqueueJob(env, 's3_scan', { sourceId, cursor: cursor || undefined });
}

export function enqueueOrganize(env: Env, options?: Record<string, unknown>): Promise<string> {
  return enqueueJob(env, 'organize', { options });
}

export function enqueueOrganizeBook(env: Env, bookId: string): Promise<string> {
  return enqueueJob(env, 'organize', { bookId });
}

export function enqueueStorageCleanup(env: Env, afterId = ''): Promise<string> {
  return enqueueJob(env, 'storage_cleanup', { options: { afterId } });
}
