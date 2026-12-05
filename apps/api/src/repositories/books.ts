import type { BookStatus, BookSummary, FileFormat, SerialStatus } from '@inkseek/shared';
import { safeJsonParse } from '@inkseek/shared';
import { BOOK_SELECT } from './books-select';
import { escapeLike } from '../lib/validation';

export interface BookRow {
  id: string;
  slug: string;
  title: string;
  normalized_title: string;
  subtitle: string | null;
  author_id: string | null;
  author_name: string | null;
  description: string | null;
  cover_key: string | null;
  cover_source: string | null;
  file_key: string | null;
  file_format: FileFormat;
  file_size: number;
  file_hash: string | null;
  word_count: number;
  chapter_count: number;
  serial_status: SerialStatus;
  writing_style: string | null;
  writing_styles: string | null;
  writing_style_source: string | null;
  category_id: string | null;
  category_name: string | null;
  rating: number | null;
  views: number;
  downloads: number;
  status: BookStatus;
  confidence: number;
  raw_filename: string | null;
  source_type: string | null;
  source_path: string | null;
  source_meta: string;
  metadata: string;
  field_locks: string;
  auto_published: number;
  merged_into: string | null;
  published_at: number | null;
  created_at: number;
  updated_at: number;
  tag_names?: string | null;
  alias_names?: string | null;
  rank?: number;
}

export function coverUrl(key: string | null | undefined): string {
  return key ? `/media/${key.replace(/^\/+/, '')}` : '/fallback-cover.svg';
}

export function rowToSummary(row: BookRow): BookSummary {
  const writingStyles = row.writing_styles
    ? row.writing_styles.split(',').map(style => style.trim()).filter(Boolean)
    : row.writing_style
      ? [row.writing_style]
      : [];
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    authorId: row.author_id,
    authorName: row.author_name,
    description: row.description,
    coverUrl: coverUrl(row.cover_key),
    wordCount: row.word_count,
    chapterCount: row.chapter_count,
    serialStatus: row.serial_status,
    writingStyle: writingStyles[0] || null,
    writingStyles,
    writingStyleSource: row.writing_style_source || (writingStyles.length ? 'ai' : 'none'),
    categoryId: row.category_id,
    categoryName: row.category_name,
    rating: row.rating,
    views: row.views,
    downloads: row.downloads,
    status: row.status,
    confidence: row.confidence,
    tags: row.tag_names ? row.tag_names.split('|').filter(Boolean) : [],
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function rowMeta(row: BookRow): Record<string, unknown> {
  return safeJsonParse<Record<string, unknown>>(row.metadata, {});
}

export function rowLocks(row: BookRow): string[] {
  return safeJsonParse<string[]>(row.field_locks, []);
}

export async function findBookByHash(db: D1Database, hash: string): Promise<BookRow | null> {
  return db.prepare(`${BOOK_SELECT} WHERE b.file_hash = ? LIMIT 1`).bind(hash).first<BookRow>();
}

export async function createBookRow(
  db: D1Database,
  input: {
    id: string;
    slug: string;
    title: string;
    normalizedTitle: string;
    authorId: string | null;
    description?: string | null;
    fileKey: string;
    fileFormat: FileFormat;
    fileSize: number;
    fileHash: string;
    rawFilename: string;
    sourceType: string;
    sourcePath?: string | null;
    sourceMeta?: Record<string, unknown>;
    status?: BookStatus;
    confidence?: number;
    serialStatus?: SerialStatus;
  }
): Promise<BookRow> {
  const timestamp = Date.now();
  await db
    .prepare(
      `INSERT INTO books
       (id, slug, title, normalized_title, author_id, description, file_key, file_format, file_size, file_hash,
        raw_filename, source_type, source_path, source_meta, status, confidence, serial_status, metadata, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`
    )
    .bind(
      input.id,
      input.slug,
      input.title,
      input.normalizedTitle,
      input.authorId,
      input.description || null,
      input.fileKey,
      input.fileFormat,
      input.fileSize,
      input.fileHash,
      input.rawFilename,
      input.sourceType,
      input.sourcePath || null,
      JSON.stringify(input.sourceMeta || {}),
      input.status || 'imported',
      input.confidence ?? 0,
      input.serialStatus || 'unknown',
      timestamp,
      timestamp
    )
    .run();
  return (await getBookRow(db, input.id))!;
}

export async function listBooksForIndex(
  db: D1Database,
  afterId: string,
  limit: number
): Promise<BookRow[]> {
  const rows = await db
    .prepare(`${BOOK_SELECT} WHERE b.id > ? ORDER BY b.id ASC LIMIT ?`)
    .bind(afterId, limit)
    .all<BookRow>();
  return rows.results;
}

export async function getBookRow(db: D1Database, id: string): Promise<BookRow | null> {
  return db.prepare(`${BOOK_SELECT} WHERE b.id = ? LIMIT 1`).bind(id).first<BookRow>();
}

export async function getBookBySlug(db: D1Database, slug: string): Promise<BookRow | null> {
  return db.prepare(`${BOOK_SELECT} WHERE b.slug = ? LIMIT 1`).bind(slug).first<BookRow>();
}

export async function findPotentialDuplicate(
  db: D1Database,
  normalizedTitle: string,
  authorId: string | null
): Promise<BookRow | null> {
  if (!normalizedTitle) return null;
  if (authorId) {
    return db
      .prepare(`${BOOK_SELECT} WHERE b.normalized_title = ? AND b.author_id = ? AND b.status != 'archived' LIMIT 1`)
      .bind(normalizedTitle, authorId)
      .first<BookRow>();
  }
  return db
    .prepare(`${BOOK_SELECT} WHERE b.normalized_title = ? AND b.status != 'archived' LIMIT 1`)
    .bind(normalizedTitle)
    .first<BookRow>();
}

const UPDATABLE = new Set([
  'slug',
  'title',
  'normalized_title',
  'subtitle',
  'author_id',
  'description',
  'cover_key',
  'cover_source',
  'file_key',
  'file_format',
  'file_size',
  'file_hash',
  'word_count',
  'chapter_count',
  'serial_status',
  'writing_style',
  'writing_styles',
  'writing_style_source',
  'category_id',
  'rating',
  'views',
  'downloads',
  'status',
  'confidence',
  'raw_filename',
  'source_type',
  'source_path',
  'source_meta',
  'metadata',
  'field_locks',
  'auto_published',
  'merged_into',
  'published_at',
  'updated_at'
]);

export async function updateBookRow(
  db: D1Database,
  id: string,
  fields: Record<string, unknown>
): Promise<void> {
  const keys = Object.keys(fields).filter(key => UPDATABLE.has(key));
  if (!keys.length) return;
  const assignments = keys.map(key => `${key} = ?`).join(', ');
  const values = keys.map(key => {
    const value = fields[key];
    if (value === undefined || value === null) return null;
    if (typeof value === 'object') return JSON.stringify(value);
    return value as string | number;
  });
  values.push(id);
  await db.prepare(`UPDATE books SET ${assignments} WHERE id = ?`).bind(...values).run();
}

export async function incrementViews(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE books SET views = views + 1 WHERE id = ?').bind(id).run();
}

export async function incrementDownloads(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE books SET downloads = downloads + 1 WHERE id = ?').bind(id).run();
}

export async function setBookStatus(
  db: D1Database,
  id: string,
  status: BookStatus,
  extra: { publishedAt?: number | null; autoPublished?: boolean } = {}
): Promise<void> {
  const sets: string[] = ['status = ?', 'updated_at = ?'];
  const values: Array<string | number | null> = [status, Date.now()];
  if (status === 'published') {
    sets.push('published_at = COALESCE(published_at, ?)');
    values.push(extra.publishedAt ?? Date.now());
    if (extra.autoPublished) sets.push('auto_published = 1');
  }
  values.push(id);
  await db.prepare(`UPDATE books SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

/** 批量改状态：7000 本级别的批次操作必须走批量 UPDATE，逐本会超出 Worker CPU。 */
export async function setBooksStatusByIds(
  db: D1Database,
  ids: string[],
  status: BookStatus,
  options: { publishedAt?: number; requireChapters?: boolean } = {}
): Promise<number> {
  if (!ids.length) return 0;
  const now = Date.now();
  let changed = 0;
  for (let index = 0; index < ids.length; index += 200) {
    const slice = ids.slice(index, index + 200);
    const placeholders = slice.map(() => '?').join(', ');
    const sets = ['status = ?', 'updated_at = ?'];
    const values: Array<string | number> = [status, now];
    if (status === 'published') {
      sets.push('published_at = COALESCE(published_at, ?)');
      values.push(options.publishedAt ?? now);
    }
    const where = [`id IN (${placeholders})`, 'merged_into IS NULL'];
    if (options.requireChapters) where.push('chapter_count > 0');
    if (status === 'published') where.push("status != 'archived'");
    const result = await db
      .prepare(`UPDATE books SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`)
      .bind(...values, ...slice)
      .run();
    changed += result.meta.changes ?? 0;
  }
  return changed;
}

export async function deleteBookRow(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM books WHERE id = ?').bind(id).run();}

/** 后台列表：支持关键词、状态、格式与分类筛选。 */
export async function listAdminBooks(
  db: D1Database,
  input: {
    q?: string;
    status?: string;
    format?: string;
    category?: string;
    page: number;
    pageSize: number;
    sort?: string;
  }
): Promise<{ rows: BookRow[]; total: number }> {
  const where: string[] = ['1 = 1'];
  const bindings: Array<string | number> = [];
  if (input.status) {
    where.push('b.status = ?');
    bindings.push(input.status);
  }
  if (input.format) {
    where.push('b.file_format = ?');
    bindings.push(input.format);
  }
  if (input.category) {
    where.push('c.slug = ?');
    bindings.push(input.category);
  }
  if (input.q) {
    const like = `%${escapeLike(input.q)}%`;
    where.push(
      "(b.title LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\' OR b.raw_filename LIKE ? ESCAPE '\\')"
    );
    bindings.push(like, like, like);
  }
  const whereSql = where.join(' AND ');
  const count = await db
    .prepare(`SELECT COUNT(*) AS count FROM books b LEFT JOIN authors a ON a.id=b.author_id LEFT JOIN categories c ON c.id=b.category_id WHERE ${whereSql}`)
    .bind(...bindings)
    .first<{ count: number }>();

  const order = input.sort === 'words' ? 'b.word_count DESC' : input.sort === 'title' ? 'b.title ASC' : 'b.created_at DESC';
  const rows = await db
    .prepare(`${BOOK_SELECT} WHERE ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...bindings, input.pageSize, (input.page - 1) * input.pageSize)
    .all<BookRow>();

  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function listReviewBooks(db: D1Database, limit: number): Promise<BookRow[]> {
  const rows = await db
    .prepare(`${BOOK_SELECT} WHERE b.status = 'pending_review' ORDER BY b.confidence ASC, b.created_at ASC LIMIT ?`)
    .bind(limit)
    .all<BookRow>();
  return rows.results;
}

/** 待审核分页：7000 本导入后待审队列可能上千，必须服务端分页。 */
export async function listReviewBooksPaged(
  db: D1Database,
  input: { page: number; pageSize: number; minConfidence?: number; maxConfidence?: number }
): Promise<{ rows: BookRow[]; total: number }> {
  const where: string[] = ["b.status = 'pending_review'"];
  const bindings: number[] = [];
  if (input.minConfidence !== undefined) {
    where.push('b.confidence >= ?');
    bindings.push(input.minConfidence);
  }
  if (input.maxConfidence !== undefined) {
    where.push('b.confidence <= ?');
    bindings.push(input.maxConfidence);
  }
  const whereSql = where.join(' AND ');
  const count = await db
    .prepare(`SELECT COUNT(*) AS count FROM books b WHERE ${whereSql}`)
    .bind(...bindings)
    .first<{ count: number }>();
  const rows = await db
    .prepare(`${BOOK_SELECT} WHERE ${whereSql} ORDER BY b.confidence ASC, b.created_at ASC LIMIT ? OFFSET ?`)
    .bind(...bindings, input.pageSize, (input.page - 1) * input.pageSize)
    .all<BookRow>();
  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function listBooksByStatus(db: D1Database, status: BookStatus, limit: number): Promise<BookRow[]> {
  const rows = await db
    .prepare(`${BOOK_SELECT} WHERE b.status = ? AND b.merged_into IS NULL ORDER BY b.updated_at DESC LIMIT ?`)
    .bind(status, limit)
    .all<BookRow>();
  return rows.results;
}

export async function countAllBooks(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM books').first<{ count: number }>();
  return row?.count ?? 0;
}

export async function getBookTotals(db: D1Database): Promise<{
  books: number;
  authors: number;
  chapters: number;
  words: number;
}> {
  const row = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM books WHERE status = 'published' AND merged_into IS NULL) AS books,
        (SELECT COUNT(*) FROM authors) AS authors,
        (SELECT COALESCE(SUM(chapter_count), 0) FROM books WHERE status = 'published' AND merged_into IS NULL) AS chapters,
        (SELECT COALESCE(SUM(word_count), 0) FROM books WHERE status = 'published' AND merged_into IS NULL) AS words`
    )
    .first<{ books: number; authors: number; chapters: number; words: number }>();
  return row || { books: 0, authors: 0, chapters: 0, words: 0 };
}

export async function getStatusCounts(db: D1Database): Promise<Record<string, number>> {
  const rows = await db.prepare('SELECT status, COUNT(*) AS count FROM books GROUP BY status').all<{ status: string; count: number }>();
  const counts: Record<string, number> = {};
  for (const row of rows.results) counts[row.status] = row.count;
  return counts;
}

export async function updateBookCover(
  db: D1Database,
  id: string,
  coverKey: string,
  source: string
): Promise<void> {
  await db
    .prepare('UPDATE books SET cover_key = ?, cover_source = ?, updated_at = ? WHERE id = ?')
    .bind(coverKey, source, Date.now(), id)
    .run();
}

export async function setBookTagsByIds(db: D1Database, bookId: string, tagIds: string[]): Promise<void> {
  const statements = [db.prepare('DELETE FROM book_tags WHERE book_id = ?').bind(bookId)];
  for (const tagId of tagIds) {
    statements.push(db.prepare('INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)').bind(bookId, tagId));
  }
  await db.batch(statements);
}

export async function setBookAliases(db: D1Database, bookId: string, aliases: string[]): Promise<void> {
  const statements = [db.prepare('DELETE FROM book_aliases WHERE book_id = ?').bind(bookId)];
  for (const alias of aliases.filter(Boolean).slice(0, 10)) {
    statements.push(
      db.prepare('INSERT OR IGNORE INTO book_aliases (book_id, alias, source) VALUES (?, ?, ?)').bind(bookId, alias, 'auto')
    );
  }
  await db.batch(statements);
}
