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

export async function claimJob(db: D1Database, id: string): Promise<JobRow | null> {
  const result = await db
    .prepare(
      `UPDATE jobs SET status = 'running', attempts = attempts + 1, started_at = ?, updated_at = ?
       WHERE id = ? AND status = 'queued' AND attempts < max_attempts`
    )
    .bind(Date.now(), Date.now(), id)
    .run();
  if (!result.meta.changes) return null;
  return getJob(db, id);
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
  input: { page: number; pageSize: number; status?: string; type?: string }
): Promise<{ rows: JobRow[]; total: number }> {
  const where: string[] = ['1 = 1'];
  const bindings: string[] = [];
  if (input.status) {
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

export async function retryJob(db: D1Database, id: string): Promise<void> {
  await db
    .prepare("UPDATE jobs SET status = 'queued', attempts = 0, last_error = NULL, finished_at = NULL, updated_at = ? WHERE id = ?")
    .bind(Date.now(), id)
    .run();
}

export async function cleanupJobs(db: D1Database, before: number): Promise<void> {
  await db.prepare("DELETE FROM jobs WHERE status IN ('success','dead') AND created_at < ?").bind(before).run();
}
