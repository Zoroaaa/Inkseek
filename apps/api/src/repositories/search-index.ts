export async function upsertBookSearch(db: D1Database, bookId: string, tokens: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM book_search WHERE book_id = ?').bind(bookId),
    db.prepare('INSERT INTO book_search (book_id, tokens) VALUES (?, ?)').bind(bookId, tokens)
  ]);
}

export async function deleteBookSearch(db: D1Database, bookId: string): Promise<void> {
  await db.prepare('DELETE FROM book_search WHERE book_id = ?').bind(bookId).run();
}

export async function rebuildSearchIndex(db: D1Database, rows: Array<{ bookId: string; tokens: string }>): Promise<void> {
  if (!rows.length) return;
  const statements = [db.prepare('DELETE FROM book_search')];
  for (const row of rows) {
    statements.push(db.prepare('INSERT INTO book_search (book_id, tokens) VALUES (?, ?)').bind(row.bookId, row.tokens));
  }
  await db.batch(statements);
}
