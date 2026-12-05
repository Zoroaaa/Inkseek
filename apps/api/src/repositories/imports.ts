import { uuid } from '../lib/ids';
import { escapeLike } from '../lib/validation';
import { updateBookRow } from './books';

export interface ImportRow {
  id: string;
  book_id: string | null;
  batch_id: string | null;
  filename: string;
  source_type: string;
  source_path: string | null;
  file_hash: string | null;
  status: string;
  error: string | null;
  evidence: string;
  created_at: number;
  updated_at: number;
}

export interface ImportBatchRow {
  batch_id: string;
  total: number;
  completed: number;
  review: number;
  duplicate: number;
  failed: number;
  created_at: number;
}

export async function createImportItem(
  db: D1Database,
  input: {
    bookId: string | null;
    filename: string;
    sourceType: string;
    sourcePath?: string | null;
    fileHash?: string | null;
    status?: string;
    evidence?: Record<string, unknown>;
    batchId?: string | null;
  }
): Promise<{ id: string }> {
  const id = uuid();
  const timestamp = Date.now();
  await db
    .prepare(
      `INSERT INTO import_items (id, book_id, batch_id, filename, source_type, source_path, file_hash, status, error, evidence, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    )
    .bind(
      id,
      input.bookId,
      input.batchId || null,
      input.filename,
      input.sourceType,
      input.sourcePath || null,
      input.fileHash || null,
      input.status || 'pending',
      JSON.stringify(input.evidence || {}),
      timestamp,
      timestamp
    )
    .run();
  // 调用方只需要 id；不再回读整行，节省一次 D1 读
  return { id };
}

export async function updateImportItem(
  db: D1Database,
  id: string,
  input: { status?: string; error?: string | null; bookId?: string | null; evidence?: Record<string, unknown> }
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [Date.now()];
  if (input.status !== undefined) {
    sets.push('status = ?');
    values.push(input.status);
  }
  if (input.error !== undefined) {
    sets.push('error = ?');
    values.push(input.error);
  }
  if (input.bookId !== undefined) {
    sets.push('book_id = ?');
    values.push(input.bookId);
  }
  if (input.evidence !== undefined) {
    sets.push('evidence = ?');
    values.push(JSON.stringify(input.evidence));
  }
  values.push(id);
  await db.prepare(`UPDATE import_items SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function listImports(
  db: D1Database,
  input: { page: number; pageSize: number; status?: string; batchId?: string; q?: string }
): Promise<{ rows: ImportRow[]; total: number }> {
  const where: string[] = [];
  const bindings: Array<string | number> = [];
  if (input.status) {
    where.push('status = ?');
    bindings.push(input.status);
  }
  if (input.batchId) {
    where.push('batch_id = ?');
    bindings.push(input.batchId);
  }
  if (input.q) {
    where.push("filename LIKE ? ESCAPE '\\'");
    bindings.push(`%${escapeLike(input.q)}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const count = await db
    .prepare(`SELECT COUNT(*) AS count FROM import_items ${whereSql}`)
    .bind(...bindings)
    .first<{ count: number }>();
  const rows = await db
    .prepare(`SELECT * FROM import_items ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .bind(...bindings, input.pageSize, (input.page - 1) * input.pageSize)
    .all<ImportRow>();
  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function listImportBatches(db: D1Database, limit = 30): Promise<ImportBatchRow[]> {
  const rows = await db
    .prepare(
      `SELECT batch_id,
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
         SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS review,
         SUM(CASE WHEN status = 'duplicate' THEN 1 ELSE 0 END) AS duplicate,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
         MIN(created_at) AS created_at
       FROM import_items
       WHERE batch_id IS NOT NULL
       GROUP BY batch_id
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .bind(limit)
    .all<ImportBatchRow>();
  return rows.results;
}

/** 分批读取整批书籍 id，避免单条 SQL 承载上万个绑定参数。 */
export async function listBookIdsByBatch(db: D1Database, batchId: string): Promise<string[]> {
  const output: string[] = [];
  for (let offset = 0; ; offset += 2000) {
    const rows = await db
      .prepare(
        'SELECT DISTINCT book_id FROM import_items WHERE batch_id = ? AND book_id IS NOT NULL LIMIT ? OFFSET ?'
      )
      .bind(batchId, 2000, offset)
      .all<{ book_id: string }>();
    output.push(...rows.results.map(row => row.book_id));
    if (rows.results.length < 2000) break;
  }
  return output;
}

export async function listRecentImports(db: D1Database, limit = 8): Promise<ImportRow[]> {
  const rows = await db.prepare('SELECT * FROM import_items ORDER BY created_at DESC LIMIT ?').bind(limit).all<ImportRow>();
  return rows.results;
}

export async function getImportByBookId(db: D1Database, bookId: string): Promise<ImportRow | null> {
  return db.prepare('SELECT * FROM import_items WHERE book_id = ? ORDER BY created_at DESC LIMIT 1').bind(bookId).first<ImportRow>();
}

export async function getImportById(db: D1Database, id: string): Promise<ImportRow | null> {
  return db.prepare('SELECT * FROM import_items WHERE id = ?').bind(id).first<ImportRow>();
}

export async function deleteImportItem(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM import_items WHERE id = ?').bind(id).run();
}

export async function markBookImportFailed(db: D1Database, bookId: string, status = 'failed'): Promise<void> {
  await updateBookRow(db, bookId, { status, updated_at: Date.now() });
}
