import type { JobType } from '../types';
import { uuid } from '../lib/ids';

export interface JobRow {
  id: string;
  type: string;
  payload: string;
  status: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  run_at: number | null;
  started_at: number | null;
  finished_at: number | null;
  created_at: number;
  updated_at: number;
}

export async function createJob(
  db: D1Database,
  type: JobType,
  payload: Record<string, unknown>,
  runAt: number | null = null
): Promise<string> {
  const id = uuid();
  const timestamp = Date.now();
  await db
    .prepare(
      'INSERT INTO jobs (id, type, payload, status, attempts, max_attempts, run_at, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 3, ?, ?, ?)'
    )
    .bind(id, type, JSON.stringify(payload), 'queued', runAt, timestamp, timestamp)
    .run();
  return id;
}

/** 任务租约：执行中的任务超过该时长视为 Worker 已崩溃，允许被重新领取。 */
export const JOB_LEASE_MS = 10 * 60 * 1000;

export async function claimJob(db: D1Database, id: string): Promise<JobRow | null> {
  const now = Date.now();
  const result = await db
    .prepare(
      `UPDATE jobs SET status = 'running', attempts = attempts + 1, started_at = ?, updated_at = ?
       WHERE id = ? AND attempts < max_attempts
         AND (status = 'queued' OR (status = 'running' AND COALESCE(updated_at, started_at, 0) < ?))`
    )
    .bind(now, now, id, now - JOB_LEASE_MS)
    .run();
  if (!result.meta.changes) return null;
  return getJob(db, id);
}

/** 长任务心跳：刷新 updated_at，避免执行中的任务被租约回收误判为僵死。 */
export async function heartbeatJob(db: D1Database, id: string): Promise<void> {
  await db
    .prepare("UPDATE jobs SET updated_at = ? WHERE id = ? AND status = 'running'")
    .bind(Date.now(), id)
    .run();
}

export async function getJob(db: D1Database, id: string): Promise<JobRow | null> {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first<JobRow>();
}

export async function markJobSuccess(db: D1Database, id: string): Promise<void> {
  await db
    .prepare("UPDATE jobs SET status = 'success', finished_at = ?, updated_at = ?, last_error = NULL WHERE id = ?")
    .bind(Date.now(), Date.now(), id)
    .run();
}

/** 失败后按尝试次数决定回到队列还是进入 dead；返回是否还会重试。 */
export async function markJobFailure(db: D1Database, id: string, error: string): Promise<boolean> {
  const job = await getJob(db, id);
  if (!job) return false;
  const retry = job.attempts < job.max_attempts;
  await db
    .prepare('UPDATE jobs SET status = ?, last_error = ?, finished_at = ?, updated_at = ? WHERE id = ?')
    .bind(retry ? 'queued' : 'dead', error.slice(0, 1000), retry ? null : Date.now(), Date.now(), id)
    .run();
  return retry;
}

export async function listJobs(
  db: D1Database,
  input: { page: number; pageSize: number; status?: string; type?: string; staleBefore?: number }
): Promise<{ rows: JobRow[]; total: number }> {
  const where: string[] = ['1 = 1'];
  const bindings: Array<string | number> = [];
  if (input.status === 'stale') {
    where.push("status = 'running' AND COALESCE(updated_at, started_at, 0) < ?");
    bindings.push(input.staleBefore ?? Date.now());
  } else if (input.status) {
    where.push('status = ?');
    bindings.push(input.status);
  }
  if (input.type) {
    where.push('type = ?');
    bindings.push(input.type);
  }
  const whereSql = where.join(' AND ');
  const count = await db
    .prepare(`SELECT COUNT(*) AS count FROM jobs WHERE ${whereSql}`)
    .bind(...bindings)
    .first<{ count: number }>();
  const rows = await db
    .prepare(`SELECT * FROM jobs WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .bind(...bindings, input.pageSize, (input.page - 1) * input.pageSize)
    .all<JobRow>();
  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function listFailedJobs(db: D1Database, limit = 6): Promise<JobRow[]> {
  const rows = await db
    .prepare("SELECT * FROM jobs WHERE status IN ('failed','dead') ORDER BY updated_at DESC LIMIT ?")
    .bind(limit)
    .all<JobRow>();
  return rows.results;
}

/** 直接判定为不可恢复失败，用于入队失败等无法靠重试恢复的场景。 */
export async function markJobDead(db: D1Database, id: string, error: string): Promise<void> {
  await db
    .prepare("UPDATE jobs SET status = 'dead', last_error = ?, finished_at = ?, updated_at = ? WHERE id = ?")
    .bind(error.slice(0, 1000), Date.now(), Date.now(), id)
    .run();
}

/**
 * 回收执行超时的任务：达到最大尝试次数的转 dead，其余重新排队。
 * 返回需要重新投递到队列的任务与已放弃数量，调用方负责 send。
 */
export async function recoverStaleJobs(
  db: D1Database,
  staleBefore: number
): Promise<{ requeue: JobRow[]; dead: number; deadJobs: JobRow[] }> {
  const stale = await db
    .prepare("SELECT * FROM jobs WHERE status = 'running' AND COALESCE(updated_at, started_at, 0) < ?")
    .bind(staleBefore)
    .all<JobRow>();
  const requeue: JobRow[] = [];
  const deadJobs: JobRow[] = [];
  for (const job of stale.results) {
    const exhausted = job.attempts >= job.max_attempts;
    await db
      .prepare(
        "UPDATE jobs SET status = ?, last_error = COALESCE(last_error, '执行超时，已自动回收'), finished_at = ?, updated_at = ? WHERE id = ?"
      )
      .bind(exhausted ? 'dead' : 'queued', exhausted ? Date.now() : null, Date.now(), job.id)
      .run();
    if (exhausted) deadJobs.push(job);
    else requeue.push(job);
  }
  return { requeue, dead: deadJobs.length, deadJobs };
}

export async function jobHealth(db: D1Database, staleBefore: number): Promise<{
  queued: number;
  running: number;
  dead: number;
  stale: number;
}> {
  const row = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued,
         SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running,
         SUM(CASE WHEN status = 'dead' THEN 1 ELSE 0 END) AS dead,
         SUM(CASE WHEN status = 'running' AND COALESCE(updated_at, started_at, 0) < ? THEN 1 ELSE 0 END) AS stale
       FROM jobs`
    )
    .bind(staleBefore)
    .first<{ queued: number | null; running: number | null; dead: number | null; stale: number | null }>();
  return {
    queued: row?.queued || 0,
    running: row?.running || 0,
    dead: row?.dead || 0,
    stale: row?.stale || 0
  };
}

export async function retryJob(db: D1Database, id: string): Promise<void> {
  await db
    .prepare("UPDATE jobs SET status = 'queued', attempts = 0, last_error = NULL, finished_at = NULL, updated_at = ? WHERE id = ?")
    .bind(Date.now(), id)
    .run();
}

export async function cleanupJobs(db: D1Database, before: number): Promise<void> {
  await db.prepare("DELETE FROM jobs WHERE status IN ('success','dead') AND created_at < ?").bind(before).run();
}
