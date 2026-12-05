import type { Env, JobMessage, JobType } from '../types';
import { createJob } from '../repositories/jobs';

export async function enqueueJob(
  env: Env,
  type: JobType,
  payload: Omit<JobMessage, 'jobId' | 'type'> = {},
  runAt: number | null = null
): Promise<string> {
  const jobId = await createJob(env.DB, type, payload as Record<string, unknown>, runAt);
  await env.JOBS.send({ jobId, type, ...payload });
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
