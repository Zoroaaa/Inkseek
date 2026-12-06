import type { BookshelfBookItem, BookshelfSyncItem } from '@inkseek/shared';
import { BOOK_SELECT_FIELDS, BOOK_SELECT_FROM } from './books-select';
import { rowToSummary, type BookRow } from './books';

interface BookshelfRow {
  book_id: string;
  is_favorite: number;
  last_chapter: number | null;
  scroll_ratio: number;
  last_read_at: number | null;
  updated_at: number;
}

export async function listUserBookshelf(db: D1Database, userId: string): Promise<BookshelfBookItem[]> {
  const rows = await db
    .prepare(
      `SELECT ub.book_id, ub.is_favorite, ub.last_chapter, ub.scroll_ratio, ub.last_read_at, ub.updated_at,
              ${BOOK_SELECT_FIELDS}
       ${BOOK_SELECT_FROM}
       JOIN user_bookshelf ub ON ub.book_id = b.id
       WHERE ub.user_id = ? AND b.status = 'published' AND b.merged_into IS NULL
       ORDER BY COALESCE(ub.last_read_at, ub.updated_at) DESC
       LIMIT 300`
    )
    .bind(userId)
    .all<BookshelfRow & BookRow>();

  return rows.results.map(row => ({
    bookId: row.book_id,
    isFavorite: row.is_favorite === 1,
    lastChapter: row.last_chapter,
    scrollRatio: row.scroll_ratio ?? 0,
    lastReadAt: row.last_read_at,
    updatedAt: row.updated_at,
    book: rowToSummary(row)
  }));
}

export async function upsertUserBookshelfItem(
  db: D1Database,
  userId: string,
  item: BookshelfSyncItem
): Promise<void> {
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO user_bookshelf (user_id, book_id, is_favorite, last_chapter, scroll_ratio, last_read_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, book_id) DO UPDATE SET
         is_favorite = CASE WHEN excluded.updated_at >= user_bookshelf.updated_at THEN excluded.is_favorite ELSE user_bookshelf.is_favorite END,
         last_chapter = CASE WHEN COALESCE(excluded.last_read_at, 0) >= COALESCE(user_bookshelf.last_read_at, 0) THEN excluded.last_chapter ELSE user_bookshelf.last_chapter END,
         scroll_ratio = CASE WHEN COALESCE(excluded.last_read_at, 0) >= COALESCE(user_bookshelf.last_read_at, 0) THEN excluded.scroll_ratio ELSE user_bookshelf.scroll_ratio END,
         last_read_at = CASE WHEN COALESCE(excluded.last_read_at, 0) >= COALESCE(user_bookshelf.last_read_at, 0) THEN excluded.last_read_at ELSE user_bookshelf.last_read_at END,
         updated_at = MAX(user_bookshelf.updated_at, excluded.updated_at)`
    )
    .bind(
      userId,
      item.bookId,
      item.isFavorite ? 1 : 0,
      item.lastChapter,
      item.scrollRatio,
      item.lastReadAt,
      now,
      item.updatedAt || now
    )
    .run();
}

export async function syncUserBookshelf(
  db: D1Database,
  userId: string,
  items: BookshelfSyncItem[]
): Promise<BookshelfBookItem[]> {
  if (items.length) {
    // 过滤不存在的书籍，避免外键失败
    const ids = [...new Set(items.map(item => item.bookId))];
    const existingSet = new Set<string>();
    for (let i = 0; i < ids.length; i += 200) {
      const slice = ids.slice(i, i + 200);
      const placeholders = slice.map(() => '?').join(', ');
      const found = await db
        .prepare(`SELECT id FROM books WHERE id IN (${placeholders}) AND status = 'published' AND merged_into IS NULL`)
        .bind(...slice)
        .all<{ id: string }>();
      for (const row of found.results) existingSet.add(row.id);
    }

    const now = Date.now();
    const validItems = items.filter(item => existingSet.has(item.bookId));
    for (let i = 0; i < validItems.length; i += 50) {
      const slice = validItems.slice(i, i + 50);
      const statements = slice.map(item =>
        db
          .prepare(
            `INSERT INTO user_bookshelf (user_id, book_id, is_favorite, last_chapter, scroll_ratio, last_read_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, book_id) DO UPDATE SET
               is_favorite = CASE WHEN excluded.updated_at >= user_bookshelf.updated_at THEN excluded.is_favorite ELSE user_bookshelf.is_favorite END,
               last_chapter = CASE WHEN COALESCE(excluded.last_read_at, 0) >= COALESCE(user_bookshelf.last_read_at, 0) THEN excluded.last_chapter ELSE user_bookshelf.last_chapter END,
               scroll_ratio = CASE WHEN COALESCE(excluded.last_read_at, 0) >= COALESCE(user_bookshelf.last_read_at, 0) THEN excluded.scroll_ratio ELSE user_bookshelf.scroll_ratio END,
               last_read_at = CASE WHEN COALESCE(excluded.last_read_at, 0) >= COALESCE(user_bookshelf.last_read_at, 0) THEN excluded.last_read_at ELSE user_bookshelf.last_read_at END,
               updated_at = MAX(user_bookshelf.updated_at, excluded.updated_at)`
          )
          .bind(
            userId,
            item.bookId,
            item.isFavorite ? 1 : 0,
            item.lastChapter,
            item.scrollRatio,
            item.lastReadAt,
            now,
            item.updatedAt || now
          )
      );
      if (statements.length) await db.batch(statements);
    }
  }
  return listUserBookshelf(db, userId);
}

export async function deleteUserBookshelfItem(db: D1Database, userId: string, bookId: string): Promise<void> {
  await db.prepare('DELETE FROM user_bookshelf WHERE user_id = ? AND book_id = ?').bind(userId, bookId).run();
}
