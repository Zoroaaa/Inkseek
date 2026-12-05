import type { Env } from '../types';
import { buildBookSearchTokens } from '../lib/search-tokens';
import { getBookRow, listBooksForIndex } from '../repositories/books';
import { upsertBookSearch, deleteBookSearch } from '../repositories/search-index';
import { enqueueJob } from './jobs';

export async function indexBook(env: Env, bookId: string): Promise<void> {
  const row = await getBookRow(env.DB, bookId);
  if (!row) return;
  const aliases = row.alias_names ? row.alias_names.split('|').filter(Boolean) : [];
  const tags = row.tag_names ? row.tag_names.split('|').filter(Boolean) : [];
  const tokens = buildBookSearchTokens({
    title: row.title,
    aliases,
    author: row.author_name || '',
    tags,
    description: row.description || '',
    writingStyle: `${row.writing_style || ''} ${row.writing_styles || ''}`
  });
  await upsertBookSearch(env.DB, bookId, tokens);
}

export async function removeBookIndex(env: Env, bookId: string): Promise<void> {
  await deleteBookSearch(env.DB, bookId);
}

/** 重建索引分批进行：每批 300 本，处理完自动续跑，避免单次 Worker CPU 超限。 */
export async function processIndexJob(
  env: Env,
  payload: { bookId?: string; options?: Record<string, unknown> }
): Promise<void> {
  if (payload.bookId) {
    await indexBook(env, payload.bookId);
    return;
  }
  const rebuild = payload.options?.rebuild === true;
  if (!rebuild) return;

  const afterId = typeof payload.options?.afterId === 'string' ? payload.options.afterId : '';
  const rows = await listBooksForIndex(env.DB, afterId, 300);
  for (const row of rows) {
    const aliases = row.alias_names ? row.alias_names.split('|').filter(Boolean) : [];
    const tags = row.tag_names ? row.tag_names.split('|').filter(Boolean) : [];
    const tokens = buildBookSearchTokens({
      title: row.title,
      aliases,
      author: row.author_name || '',
      tags,
      description: row.description || '',
      writingStyle: `${row.writing_style || ''} ${row.writing_styles || ''}`
    });
    await upsertBookSearch(env.DB, row.id, tokens);
  }
  if (rows.length === 300) {
    await enqueueJob(env, 'index', { options: { rebuild: true, afterId: rows[rows.length - 1]!.id } });
  }
}
