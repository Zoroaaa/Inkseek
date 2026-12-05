import { Hono } from 'hono';
import type { Context } from 'hono';
import { AppError, formatFileSize, safeJsonParse } from '@inkseek/shared';
import type { AppEnv } from '../types';
import type { BookRow } from '../repositories/books';
import { coverUrl } from '../repositories/books';
import { getSettings, settingBool, settingNumber, type SettingsMap } from '../repositories/settings';
import { getBookRow } from '../repositories/books';
import { searchBooks, listPublishedForSync } from '../repositories/search';
import { categoriesPayload, downloadEnabled, tagsPayload } from '../services/search-service';
import { readManifest } from '../pipelines/derived';
import { ok } from '../lib/response';
import { parseIntParam } from '../lib/validation';

export const openRoutes = new Hono<AppEnv>();

const RATE_WINDOW_MS = 60_000;

/** 按客户端 IP 做分钟级固定窗口限流；设为 0 表示关闭。 */
async function enforceRateLimit(c: Context<AppEnv>, settings: SettingsMap): Promise<void> {
  const limit = Math.round(settingNumber(settings, 'open_api_rate_limit', 120));
  if (!Number.isFinite(limit) || limit <= 0) return;

  const ip =
    c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const windowStart = Math.floor(Date.now() / RATE_WINDOW_MS) * RATE_WINDOW_MS;
  const bucket = `${ip}:${windowStart}`;

  const row = await c.env.DB.prepare(
    `INSERT INTO open_api_rate_limits (bucket, count, created_at) VALUES (?, 1, ?)
     ON CONFLICT(bucket) DO UPDATE SET count = count + 1
     RETURNING count`
  )
    .bind(bucket, Date.now())
    .first<{ count: number }>();
  const used = row?.count ?? 1;

  c.header('X-RateLimit-Limit', String(limit));
  c.header('X-RateLimit-Remaining', String(Math.max(0, limit - used)));
  if (used > limit) {
    c.header('Retry-After', String(Math.ceil((windowStart + RATE_WINDOW_MS - Date.now()) / 1000)));
    throw new AppError('RATE_LIMITED', `请求过于频繁，每分钟最多 ${limit} 次`);
  }
}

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
  await enforceRateLimit(c, settings);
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
    updatedAt: row.updated_at,
    ...(allowDownload ? { downloadUrl: `${env.SITE_URL}/api/books/${row.id}/download` } : {})
  };
}

openRoutes.get('/search', async c => {
  const keyword = (c.req.query('q') || '').slice(0, 100);
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 50);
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

openRoutes.get('/books', async c => {
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const rawSince = Number(c.req.query('updated_since') || 0);
  const updatedSince = Number.isFinite(rawSince) && rawSince > 0 ? Math.floor(rawSince) : 0;
  const [{ rows, total }, allowDownload] = await Promise.all([
    listPublishedForSync(c.env.DB, updatedSince, page, pageSize),
    downloadEnabled(c.env)
  ]);
  return ok(c, {
    resultType: 'novel',
    page,
    pageSize,
    total,
    hasMore: page * pageSize < total,
    updatedSince,
    // 下一页请求把这个值带上即可继续增量拉取
    nextUpdatedSince: rows.length ? rows[rows.length - 1]!.updated_at : updatedSince,
    novels: rows.map(row => toNovel(c.env, row, allowDownload))
  });
});

openRoutes.get('/tags', async c => ok(c, await tagsPayload(c.env)));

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
