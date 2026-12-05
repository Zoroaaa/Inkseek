import { uuid } from '../lib/ids';
import { updateBookRow } from './books';

export interface ImportRow {
  id: string;
  book_id: string | null;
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
  }
): Promise<ImportRow> {
  const id = uuid();
  const timestamp = Date.now();
  await db
    .prepare(
      `INSERT INTO import_items (id, book_id, filename, source_type, source_path, file_hash, status, error, evidence, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    )
    .bind(
      id,
      input.bookId,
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
  return (await db.prepare('SELECT * FROM import_items WHERE id = ?').bind(id).first<ImportRow>())!;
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
  input: { page: number; pageSize: number; status?: string }
): Promise<{ rows: ImportRow[]; total: number }> {
  const where = input.status ? 'WHERE status = ?' : '';
  const bindings: Array<string | number> = input.status ? [input.status] : [];
  const count = await db
    .prepare(`SELECT COUNT(*) AS count FROM import_items ${where}`)
    .bind(...bindings)
    .first<{ count: number }>();
  const rows = await db
    .prepare(`SELECT * FROM import_items ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .bind(...bindings, input.pageSize, (input.page - 1) * input.pageSize)
    .all<ImportRow>();
  return { rows: rows.results, total: count?.count ?? 0 };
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
