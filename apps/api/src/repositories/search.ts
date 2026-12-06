import type { BookRow } from './books';
import { BOOK_SELECT, BOOK_SELECT_FIELDS, BOOK_SELECT_FROM } from './books-select';
import { planQuery } from '../lib/search-tokens';
import { escapeLike } from '../lib/validation';

export interface SearchParams {
  q: string;
  page: number;
  pageSize: number;
  category?: string;
  tag?: string;
  status?: string;
  sort?: 'relevance' | 'latest' | 'popular' | 'words';
}

function buildFilters(params: SearchParams): { where: string; bindings: Array<string | number> } {
  const where: string[] = ["b.status = 'published'", 'b.merged_into IS NULL'];
  const bindings: Array<string | number> = [];
  if (params.category) {
    if (params.category === '__uncategorized__' || params.category === 'weifenlei') {
      where.push("(b.category_id IS NULL OR c.slug = 'weifenlei')");
    } else {
      where.push('c.slug = ?');
      bindings.push(params.category);
    }
  }
  if (params.tag) {
    where.push(
      'EXISTS (SELECT 1 FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.book_id = b.id AND t.slug = ?)'
    );
    bindings.push(params.tag);
  }
  if (params.status && ['completed', 'ongoing', 'unknown'].includes(params.status)) {
    where.push('b.serial_status = ?');
    bindings.push(params.status);
  }
  return { where: where.join(' AND '), bindings };
}

function orderBy(params: SearchParams, fts: boolean): string {
  switch (params.sort) {
    case 'latest':
      return 'b.published_at DESC, b.id DESC';
    case 'popular':
      return 'b.views DESC, b.published_at DESC';
    case 'words':
      return 'b.word_count DESC';
    default:
      return fts ? 'm.rank ASC, b.views DESC' : 'b.views DESC, b.published_at DESC';
  }
}

async function searchFts(db: D1Database, params: SearchParams, ftsQuery: string): Promise<{ rows: BookRow[]; total: number }> {
  const filters = buildFilters(params);
  const order = orderBy(params, true);
  const cte = `WITH matched AS (
    SELECT book_id, bm25(book_search) AS rank FROM book_search WHERE tokens MATCH ?
  )`;

  const rows = await db
    .prepare(
      `${cte}
       SELECT ${BOOK_SELECT_FIELDS}, m.rank, COUNT(*) OVER() AS total_count
       FROM matched m
       JOIN books b ON b.id = m.book_id
       LEFT JOIN authors a ON a.id = b.author_id
       LEFT JOIN categories c ON c.id = b.category_id
       WHERE ${filters.where}
       ORDER BY ${order}
       LIMIT ? OFFSET ?`
    )
    .bind(ftsQuery, ...filters.bindings, params.pageSize, (params.page - 1) * params.pageSize)
    .all<BookRow & { total_count?: number }>();

  const first = rows.results[0];
  if (first) return { rows: rows.results, total: first.total_count ?? rows.results.length };
  // 只有翻到空页时才补 COUNT，避免常见请求多一次 D1 往返
  if (params.page === 1) return { rows: rows.results, total: 0 };

  const count = await db
    .prepare(
      `${cte}
       SELECT COUNT(*) AS count
       FROM matched m
       JOIN books b ON b.id = m.book_id
       LEFT JOIN authors a ON a.id = b.author_id
       LEFT JOIN categories c ON c.id = b.category_id
       WHERE ${filters.where}`
    )
    .bind(ftsQuery, ...filters.bindings)
    .first<{ count: number }>();

  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function searchLike(db: D1Database, params: SearchParams): Promise<{ rows: BookRow[]; total: number }> {
  const filters = buildFilters(params);
  const like = `%${escapeLike(params.q)}%`;
  const whereParts = [filters.where];
  const bindings = [...filters.bindings];
  if (params.q) {
    whereParts.push(
      "(b.title LIKE ? ESCAPE '\\' OR a.name LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM book_aliases ba WHERE ba.book_id = b.id AND ba.alias LIKE ? ESCAPE '\\') OR b.description LIKE ? ESCAPE '\\')"
    );
    bindings.push(like, like, like, like);
  }
  const where = whereParts.join(' AND ');
  const order =
    params.sort === 'latest'
      ? 'b.published_at DESC'
      : params.sort === 'popular'
        ? 'b.views DESC'
        : params.sort === 'words'
          ? 'b.word_count DESC'
          : 'b.views DESC, b.published_at DESC';

  const rows = await db
    .prepare(
      `SELECT ${BOOK_SELECT_FIELDS}, COUNT(*) OVER() AS total_count
       ${BOOK_SELECT_FROM}
       WHERE ${where}
       ORDER BY ${order}
       LIMIT ? OFFSET ?`
    )
    .bind(...bindings, params.pageSize, (params.page - 1) * params.pageSize)
    .all<BookRow & { total_count?: number }>();

  const first = rows.results[0];
  if (first) return { rows: rows.results, total: first.total_count ?? rows.results.length };
  if (params.page === 1) return { rows: rows.results, total: 0 };

  const count = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM books b
       LEFT JOIN authors a ON a.id = b.author_id
       LEFT JOIN categories c ON c.id = b.category_id
       WHERE ${where}`
    )
    .bind(...bindings)
    .first<{ count: number }>();

  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function searchBooks(
  db: D1Database,
  params: SearchParams,
  mode: 'fts' | 'like' = 'fts'
): Promise<{ rows: BookRow[]; total: number; usedMode: 'fts' | 'like' }> {
  const plan = planQuery(params.q);
  if (!params.q || mode === 'like' || plan.mode === 'like') {
    return { ...(await searchLike(db, params)), usedMode: 'like' };
  }
  try {
    return { ...(await searchFts(db, params, plan.ftsQuery)), usedMode: 'fts' };
  } catch (error) {
    console.error('[inkseek] FTS query failed, falling back to LIKE', error instanceof Error ? error.message : String(error));
    return { ...(await searchLike(db, params)), usedMode: 'like' };
  }
}

/** Open API 增量同步：按 updated_at 升序返回，游标使用上一页最后一本的 updatedAt。 */
export async function listPublishedForSync(
  db: D1Database,
  updatedSince: number,
  page: number,
  pageSize: number
): Promise<{ rows: BookRow[]; total: number }> {
  const where = ["b.status = 'published'", 'b.merged_into IS NULL'];
  const bindings: number[] = [];
  if (updatedSince > 0) {
    where.push('b.updated_at > ?');
    bindings.push(updatedSince);
  }
  const whereSql = where.join(' AND ');
  const rows = await db
    .prepare(
      `SELECT ${BOOK_SELECT_FIELDS}, COUNT(*) OVER() AS total_count
       ${BOOK_SELECT_FROM}
       WHERE ${whereSql}
       ORDER BY b.updated_at ASC, b.id ASC
       LIMIT ? OFFSET ?`
    )
    .bind(...bindings, pageSize, (page - 1) * pageSize)
    .all<BookRow & { total_count?: number }>();

  const first = rows.results[0];
  if (first) return { rows: rows.results, total: first.total_count ?? rows.results.length };
  if (page === 1) return { rows: rows.results, total: 0 };

  const count = await db
    .prepare(`SELECT COUNT(*) AS count FROM books b WHERE ${whereSql}`)
    .bind(...bindings)
    .first<{ count: number }>();
  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function listPublished(
  db: D1Database,
  sort: 'latest' | 'popular',
  limit: number
): Promise<BookRow[]> {
  const order = sort === 'latest' ? 'b.published_at DESC' : 'b.views DESC';
  const rows = await db
    .prepare(
      `${BOOK_SELECT} WHERE b.status = 'published' AND b.merged_into IS NULL ORDER BY ${order} LIMIT ?`
    )
    .bind(limit)
    .all<BookRow>();
  return rows.results;
}

/** 随机推荐：先取总数再随机 OFFSET，避免 ORDER BY RANDOM() 的全表排序。 */
export async function listRandomPublished(db: D1Database, limit: number): Promise<BookRow[]> {
  const total = await db
    .prepare("SELECT COUNT(*) AS count FROM books WHERE status = 'published' AND merged_into IS NULL")
    .first<{ count: number }>();
  const count = total?.count ?? 0;
  if (!count) return [];
  const offset = Math.floor(Math.random() * (Math.max(0, count - limit) + 1));
  const rows = await db
    .prepare(
      `${BOOK_SELECT} WHERE b.status = 'published' AND b.merged_into IS NULL ORDER BY b.id LIMIT ? OFFSET ?`
    )
    .bind(limit, offset)
    .all<BookRow>();
  return rows.results;
}

export async function suggestions(
  db: D1Database,
  keyword: string,
  limit = 8
): Promise<Array<{ type: 'book' | 'author'; text: string; slug: string }>> {
  const like = `%${escapeLike(keyword)}%`;
  const plan = planQuery(keyword);
  const books =
    plan.mode === 'fts'
      ? await db
          .prepare(
            `SELECT b.title AS text, b.id AS slug
             FROM book_search
             JOIN books b ON b.id = book_search.book_id
             WHERE book_search.tokens MATCH ?
               AND b.status = 'published' AND b.merged_into IS NULL
             ORDER BY bm25(book_search), b.views DESC
             LIMIT ?`
          )
          .bind(plan.ftsQuery, limit)
          .all<{ text: string; slug: string }>()
      : await db
          .prepare(
            "SELECT title AS text, id AS slug FROM books WHERE status='published' AND merged_into IS NULL AND title LIKE ? ESCAPE '\\' ORDER BY views DESC LIMIT ?"
          )
          .bind(like, limit)
          .all<{ text: string; slug: string }>();
  const authors = await db
    .prepare(
      "SELECT a.name AS text, a.id AS slug FROM authors a JOIN books b ON b.author_id = a.id AND b.status='published' WHERE a.name LIKE ? ESCAPE '\\' GROUP BY a.id ORDER BY COUNT(*) DESC LIMIT ?"
    )
    .bind(like, Math.max(2, Math.floor(limit / 2)))
    .all<{ text: string; slug: string }>();

  return [
    ...books.results.map(item => ({ type: 'book' as const, ...item })),
    ...authors.results.map(item => ({ type: 'author' as const, ...item }))
  ];
}
