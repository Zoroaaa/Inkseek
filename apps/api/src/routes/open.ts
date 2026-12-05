import { Hono } from 'hono';
import { AppError, formatFileSize, safeJsonParse } from '@inkseek/shared';
import type { AppEnv } from '../types';
import type { BookRow } from '../repositories/books';
import { coverUrl } from '../repositories/books';
import { getSettings, settingBool } from '../repositories/settings';
import { getBookRow } from '../repositories/books';
import { searchBooks } from '../repositories/search';
import { categoriesPayload, downloadEnabled } from '../services/search-service';
import { readManifest } from '../pipelines/derived';
import { ok } from '../lib/response';

export const openRoutes = new Hono<AppEnv>();

openRoutes.use('*', async (c, next) => {
  const settings = await getSettings(c.env.DB);
  const allowed = (settings.cors_origins || '*')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  const origin = c.req.header('origin');
  if (origin && (allowed.includes('*') || allowed.includes(origin))) {
    c.header('Access-Control-Allow-Origin', allowed.includes('*') ? '*' : origin);
    c.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');
    c.header('Vary', 'Origin');
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204);

  if (!settingBool(settings, 'open_api_enabled', true)) {
    throw new AppError('FORBIDDEN', 'Open API 已关闭');
  }
  const configured = settings.open_api_key;
  if (configured) {
    const provided = c.req.header('x-api-key') || c.req.query('key');
    if (provided !== configured) throw new AppError('UNAUTHORIZED', 'Open API Key 无效');
  }
  c.header('Cache-Control', 'public, max-age=60');
  await next();
});

function absoluteCover(env: AppEnv['Bindings'], row: BookRow): string {
  return new URL(coverUrl(row.cover_key), env.SITE_URL).toString();
}

function toNovel(env: AppEnv['Bindings'], row: BookRow, allowDownload: boolean) {
  const metadata = safeJsonParse<Record<string, unknown>>(row.metadata, {});
  const publisher = typeof metadata.publisher === 'string' ? metadata.publisher : '';
  const year = typeof metadata.year === 'string' ? metadata.year : '';
  return {
    id: row.id,
    title: row.title,
    author: row.author_name || '',
    description: row.description || '',
    publisher: publisher || '墨寻 Inkseek',
    cover: absoluteCover(env, row),
    language: '中文',
    format: row.file_format.toUpperCase(),
    size: formatFileSize(row.file_size),
    year,
    category: row.category_name || '小说',
    writingStyle: row.writing_style || undefined,
    writingStyles: row.writing_styles
      ? row.writing_styles.split(',').map(style => style.trim()).filter(Boolean)
      : row.writing_style
        ? [row.writing_style]
        : [],
    source: '墨寻 Inkseek',
    detailUrl: `${env.SITE_URL}/book/${row.id}`,
    siteUrl: `${env.SITE_URL}/book/${row.id}`,
    ...(allowDownload ? { downloadUrl: `${env.SITE_URL}/api/books/${row.id}/download` } : {})
  };
}

openRoutes.get('/search', async c => {
  const keyword = (c.req.query('q') || '').slice(0, 100);
  const page = Math.max(1, Number(c.req.query('page') || 1));
  const pageSize = Math.min(50, Math.max(1, Number(c.req.query('pageSize') || 20)));
  const style = (c.req.query('style') || '').slice(0, 20);
  if (!keyword) throw new AppError('BAD_REQUEST', '缺少搜索关键词 q');
  const settings = await getSettings(c.env.DB);
  const mode = settings.search_mode === 'like' ? 'like' : 'fts';
  const [result, allowDownload] = await Promise.all([
    searchBooks(
      c.env.DB,
      { q: keyword, page, pageSize, sort: 'relevance', ...(style ? { style } : {}) },
      mode
    ),
    downloadEnabled(c.env)
  ]);
  const novels = result.rows.map(row => toNovel(c.env, row, allowDownload));
  return ok(c, {
    resultType: 'novel',
    keyword,
    page,
    pageSize,
    total: result.total,
    hasMore: page * pageSize < result.total,
    novels
  });
});

openRoutes.get('/books/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const [book, allowDownload] = await Promise.all([getBookRow(c.env.DB, id), downloadEnabled(c.env)]);
  if (!book || book.status !== 'published' || book.merged_into) throw new AppError('NOT_FOUND');
  const manifest = await readManifest(c.env, id);
  return ok(c, {
    ...toNovel(c.env, book, allowDownload),
    chapterCount: manifest?.chapterCount || book.chapter_count,
    chapters: manifest?.chapters.slice(0, 200).map(chapter => ({
      index: chapter.index,
      title: chapter.title,
      chars: chapter.chars
    })) || []
  });
});

openRoutes.get('/books/:id/chapters', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const book = await getBookRow(c.env.DB, id);
  if (!book || book.status !== 'published' || book.merged_into) throw new AppError('NOT_FOUND');
  const manifest = await readManifest(c.env, id);
  return ok(c, {
    total: manifest?.chapterCount || 0,
    chapters:
      manifest?.chapters.map(chapter => ({ index: chapter.index, title: chapter.title, chars: chapter.chars })) || []
  });
});

openRoutes.get('/categories', async c => ok(c, await categoriesPayload(c.env)));
