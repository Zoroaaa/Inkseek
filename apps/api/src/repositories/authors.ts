import { normalizeTitleKey, safeJsonParse } from '@inkseek/shared';
import { uuid } from '../lib/ids';
import type { BookRow } from './books';

export interface AuthorRow {
  id: string;
  name: string;
  normalized_name: string;
  aliases: string;
  bio: string | null;
  avatar_key: string | null;
  created_at: number;
  updated_at: number;
}

export async function ensureAuthor(db: D1Database, name: string): Promise<AuthorRow | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const normalized = normalizeTitleKey(trimmed) || trimmed.toLowerCase();
  const existing = await db
    .prepare('SELECT * FROM authors WHERE normalized_name = ? LIMIT 1')
    .bind(normalized)
    .first<AuthorRow>();
  if (existing) return existing;

  const id = uuid();
  const timestamp = Date.now();
  try {
    await db
      .prepare('INSERT INTO authors (id, name, normalized_name, aliases, bio, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, trimmed, normalized, '[]', null, timestamp, timestamp)
      .run();
  } catch (error) {
    // 并发导入同一作者时唯一索引会冲突，回查已存在记录
    const raced = await db
      .prepare('SELECT * FROM authors WHERE normalized_name = ? LIMIT 1')
      .bind(normalized)
      .first<AuthorRow>();
    if (raced) return raced;
    throw error;
  }
  return db.prepare('SELECT * FROM authors WHERE id = ?').bind(id).first<AuthorRow>();
}

export async function getAuthor(db: D1Database, id: string): Promise<AuthorRow | null> {
  return db.prepare('SELECT * FROM authors WHERE id = ?').bind(id).first<AuthorRow>();
}

export async function updateAuthor(
  db: D1Database,
  id: string,
  input: { name?: string; bio?: string | null; aliases?: string[] }
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [Date.now()];
  if (input.name !== undefined) {
    sets.push('name = ?', 'normalized_name = ?');
    values.push(input.name.trim(), normalizeTitleKey(input.name) || input.name.trim().toLowerCase());
  }
  if (input.bio !== undefined) {
    sets.push('bio = ?');
    values.push(input.bio);
  }
  if (input.aliases !== undefined) {
    sets.push('aliases = ?');
    values.push(JSON.stringify(input.aliases));
  }
  values.push(id);
  await db.prepare(`UPDATE authors SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export function authorAliases(row: AuthorRow): string[] {
  return safeJsonParse<string[]>(row.aliases, []);
}

export async function listAuthorBooks(db: D1Database, authorId: string, limit = 60): Promise<BookRow[]> {
  const rows = await db
    .prepare(
      `SELECT b.*, a.name AS author_name, c.name AS category_name,
        (SELECT group_concat(t.name, '|') FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.book_id = b.id) AS tag_names,
        (SELECT group_concat(ba.alias, '|') FROM book_aliases ba WHERE ba.book_id = b.id) AS alias_names
       FROM books b
       LEFT JOIN authors a ON a.id = b.author_id
       LEFT JOIN categories c ON c.id = b.category_id
       WHERE b.author_id = ? AND b.status = 'published' AND b.merged_into IS NULL
       ORDER BY b.views DESC, b.published_at DESC LIMIT ?`
    )
    .bind(authorId, limit)
    .all<BookRow>();
  return rows.results;
}

export async function countAuthorBooks(db: D1Database, authorId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS count FROM books WHERE author_id = ? AND status = 'published' AND merged_into IS NULL")
    .bind(authorId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}
