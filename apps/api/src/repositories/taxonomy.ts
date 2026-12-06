import { normalizeTagsToVocabulary, parseTagVocabulary, TAG_SYNONYM_MAP } from '@inkseek/shared';
import { uuid, shortId } from '../lib/ids';

export interface CategoryRow {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  description: string | null;
  sort: number;
  created_at: number;
  updated_at: number;
  book_count?: number;
}

export interface TagRow {
  id: string;
  name: string;
  slug: string;
  kind: string;
  created_at: number;
  book_count?: number;
}

export async function listCategories(db: D1Database, onlyPublished = true): Promise<CategoryRow[]> {
  const condition = onlyPublished ? "AND b.status = 'published' AND b.merged_into IS NULL" : '';
  const rows = await db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM books b WHERE b.category_id = c.id ${condition}) AS book_count
       FROM categories c ORDER BY c.sort ASC, c.name ASC`
    )
    .all<CategoryRow>();
  return rows.results;
}

export async function getCategoryBySlug(db: D1Database, slug: string): Promise<CategoryRow | null> {
  return db.prepare('SELECT * FROM categories WHERE slug = ?').bind(slug).first<CategoryRow>();
}

export async function getCategory(db: D1Database, id: string): Promise<CategoryRow | null> {
  return db.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first<CategoryRow>();
}

export async function createCategory(
  db: D1Database,
  input: { name: string; slug: string; description?: string | null; parentId?: string | null; sort?: number }
): Promise<CategoryRow> {
  const id = uuid();
  const timestamp = Date.now();
  await db
    .prepare(
      'INSERT INTO categories (id, parent_id, name, slug, description, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(id, input.parentId || null, input.name, input.slug, input.description || null, input.sort ?? 100, timestamp, timestamp)
    .run();
  return (await getCategory(db, id))!;
}

export async function updateCategory(
  db: D1Database,
  id: string,
  input: { name?: string; slug?: string; description?: string | null; parentId?: string | null; sort?: number }
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [Date.now()];
  if (input.name !== undefined) {
    sets.push('name = ?');
    values.push(input.name);
  }
  if (input.slug !== undefined) {
    sets.push('slug = ?');
    values.push(input.slug);
  }
  if (input.description !== undefined) {
    sets.push('description = ?');
    values.push(input.description);
  }
  if (input.parentId !== undefined) {
    sets.push('parent_id = ?');
    values.push(input.parentId || null);
  }
  if (input.sort !== undefined) {
    sets.push('sort = ?');
    values.push(input.sort);
  }
  values.push(id);
  await db.prepare(`UPDATE categories SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function deleteCategory(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE books SET category_id = NULL WHERE category_id = ?').bind(id).run();
  await db.prepare('DELETE FROM categories WHERE id = ?').bind(id).run();
}

/** 按给定顺序重排分类：sort 按 10 递增，数组顺序即前台展示顺序。 */
export async function reorderCategories(db: D1Database, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const timestamp = Date.now();
  const statements = ids.map((id, index) =>
    db
      .prepare('UPDATE categories SET sort = ?, updated_at = ? WHERE id = ?')
      .bind((index + 1) * 10, timestamp, id)
  );
  await db.batch(statements);
}

export async function listTags(db: D1Database, limit = 100, onlyPublished = true): Promise<TagRow[]> {
  const condition = onlyPublished ? "AND b.status = 'published' AND b.merged_into IS NULL" : '';
  const rows = await db
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM book_tags bt JOIN books b ON b.id = bt.book_id WHERE bt.tag_id = t.id ${condition}) AS book_count
       FROM tags t ORDER BY book_count DESC, t.name ASC LIMIT ?`
    )
    .bind(limit)
    .all<TagRow>();
  return rows.results;
}

export async function getTagBySlug(db: D1Database, slug: string): Promise<TagRow | null> {
  return db.prepare('SELECT * FROM tags WHERE slug = ?').bind(slug).first<TagRow>();
}

export function tagSlug(name: string): string {
  const ascii = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii || `tag-${shortId(6)}`;
}

export async function ensureTag(db: D1Database, name: string, kind = 'tag'): Promise<TagRow | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const existing = await db.prepare('SELECT * FROM tags WHERE name = ? LIMIT 1').bind(trimmed).first<TagRow>();
  if (existing) return existing;
  let slug = tagSlug(trimmed);
  const slugTaken = await db.prepare('SELECT id FROM tags WHERE slug = ?').bind(slug).first<{ id: string }>();
  if (slugTaken) slug = `${slug}-${shortId(4)}`;
  const id = uuid();
  try {
    await db
      .prepare('INSERT INTO tags (id, name, slug, kind, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, trimmed, slug, kind, Date.now())
      .run();
  } catch (error) {
    const raced = await db.prepare('SELECT * FROM tags WHERE name = ? LIMIT 1').bind(trimmed).first<TagRow>();
    if (raced) return raced;
    throw error;
  }
  return db.prepare('SELECT * FROM tags WHERE id = ?').bind(id).first<TagRow>();
}

export async function getAllowedTagVocabulary(db: D1Database): Promise<string[]> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'ai_tag_vocabulary'").first<{ value: string }>();
  return parseTagVocabulary(row?.value);
}

export async function setBookTagsByName(
  db: D1Database,
  bookId: string,
  names: string[],
  vocabulary?: string[]
): Promise<void> {
  const allowed = vocabulary && vocabulary.length ? vocabulary : await getAllowedTagVocabulary(db);
  const uniqueNames = normalizeTagsToVocabulary(names, allowed);
  const tags: TagRow[] = [];
  for (const name of uniqueNames) {
    const tag = await ensureTag(db, name);
    if (tag) tags.push(tag);
  }
  const statements = [db.prepare('DELETE FROM book_tags WHERE book_id = ?').bind(bookId)];
  for (const tag of tags) {
    statements.push(db.prepare('INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)').bind(bookId, tag.id));
  }
  await db.batch(statements);
}

/** 将全库已有标签统一映射到内置/配置标签范围内，并清理范围外孤立标签。 */
export async function normalizeLibraryTags(
  db: D1Database
): Promise<{ ensured: number; mapped: number; removed: number }> {
  const allowed = await getAllowedTagVocabulary(db);
  const allowedSet = new Set(allowed);
  let ensured = 0;
  for (const name of allowed) {
    const existed = await db.prepare('SELECT id FROM tags WHERE name = ? LIMIT 1').bind(name).first<{ id: string }>();
    if (!existed) {
      await ensureTag(db, name);
      ensured += 1;
    }
  }

  const allTags = (await db.prepare('SELECT id, name FROM tags').all<{ id: string; name: string }>()).results;
  let mapped = 0;
  let removed = 0;

  for (const tag of allTags) {
    if (allowedSet.has(tag.name)) continue;
    const targetName = TAG_SYNONYM_MAP[tag.name];
    if (targetName && allowedSet.has(targetName)) {
      const target = await ensureTag(db, targetName);
      if (target && target.id !== tag.id) {
        await db
          .prepare('INSERT OR IGNORE INTO book_tags (book_id, tag_id) SELECT book_id, ? FROM book_tags WHERE tag_id = ?')
          .bind(target.id, tag.id)
          .run();
        mapped += 1;
      }
    } else {
      removed += 1;
    }
    await db.prepare('DELETE FROM book_tags WHERE tag_id = ?').bind(tag.id).run();
    await db.prepare('DELETE FROM tags WHERE id = ?').bind(tag.id).run();
  }

  return { ensured, mapped, removed };
}

export async function createTag(db: D1Database, input: { name: string; slug: string; kind?: string }): Promise<TagRow> {
  const id = uuid();
  await db
    .prepare('INSERT INTO tags (id, name, slug, kind, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, input.name.trim(), input.slug, input.kind || 'tag', Date.now())
    .run();
  return (await db.prepare('SELECT * FROM tags WHERE id = ?').bind(id).first<TagRow>())!;
}

export async function updateTag(
  db: D1Database,
  id: string,
  input: { name?: string; slug?: string; kind?: string }
): Promise<void> {
  const sets: string[] = [];
  const values: string[] = [];
  if (input.name !== undefined) {
    sets.push('name = ?');
    values.push(input.name.trim());
  }
  if (input.slug !== undefined) {
    sets.push('slug = ?');
    values.push(input.slug);
  }
  if (input.kind !== undefined) {
    sets.push('kind = ?');
    values.push(input.kind);
  }
  if (!sets.length) return;
  values.push(id);
  await db.prepare(`UPDATE tags SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function deleteTag(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM book_tags WHERE tag_id = ?').bind(id).run();
  await db.prepare('DELETE FROM tags WHERE id = ?').bind(id).run();
}

export async function mergeTags(db: D1Database, sourceId: string, targetId: string): Promise<void> {
  await db
    .prepare('INSERT OR IGNORE INTO book_tags (book_id, tag_id) SELECT book_id, ? FROM book_tags WHERE tag_id = ?')
    .bind(targetId, sourceId)
    .run();
  await db.prepare('DELETE FROM book_tags WHERE tag_id = ?').bind(sourceId).run();
  await db.prepare('DELETE FROM tags WHERE id = ?').bind(sourceId).run();
}
