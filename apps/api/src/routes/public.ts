import { Hono } from 'hono';
import { AppError } from '@inkseek/shared';
import { searchQuerySchema } from '@inkseek/shared';
import type { AppEnv } from '../types';
import { edgeCache } from '../lib/cache';
import { ok } from '../lib/response';
import { parseQuery, parseIntParam } from '../lib/validation';
import { detectEdition } from '../lib/edition';
import { getBookRow, incrementDownloads, incrementViews } from '../repositories/books';
import { readChapter, readManifest } from '../pipelines/derived';
import { toBookDetail } from '../services/book-service';
import {
  authorPayload,
  categoriesPayload,
  categoryPayload,
  doSearch,
  homePayload,
  rankPayload,
  sitePayload,
  suggestPayload,
  tagPayload,
  tagsPayload,
  downloadEnabled
} from '../services/search-service';

export const publicRoutes = new Hono<AppEnv>();

// 公开读接口走边缘缓存；搜索只在无关键词（列表/分类/标签浏览）时缓存，避免参数空间爆炸。
publicRoutes.use('/site', edgeCache(300));
publicRoutes.use('/home', edgeCache(60));
publicRoutes.use('/categories', edgeCache(300));
publicRoutes.use('/categories/:slug', edgeCache(120));
publicRoutes.use('/tags', edgeCache(300));
publicRoutes.use('/tags/:slug', edgeCache(120));
publicRoutes.use('/authors/:id', edgeCache(300));
publicRoutes.use('/rank', edgeCache(60));
publicRoutes.use('/books/:id', edgeCache(120));
publicRoutes.use('/books/:id/chapters', edgeCache(60));
publicRoutes.use('/books/:id/chapters/:index', edgeCache(300));
publicRoutes.use(
  '/search',
  edgeCache(60, { cacheable: url => !(url.searchParams.get('q') || '').trim() })
);

async function requirePublishedBook(env: AppEnv['Bindings'], id: string) {
  const book = await getBookRow(env.DB, id);
  if (!book || book.status !== 'published' || book.merged_into) throw new AppError('NOT_FOUND', '书籍不存在或未发布');
  return book;
}

publicRoutes.get('/site', async c => ok(c, await sitePayload(c.env)));

publicRoutes.get('/home', async c => ok(c, await homePayload(c.env)));

publicRoutes.get('/search', async c => {
  const query = parseQuery(c, searchQuerySchema);
  const result = await doSearch(c.env, {
    q: query.q,
    page: query.page,
    pageSize: query.pageSize,
    category: query.category,
    tag: query.tag,
    status: query.status,
    sort: query.sort
  });
  return ok(c, result);
});

publicRoutes.get('/suggest', async c => {
  const q = (c.req.query('q') || '').trim();
  if (!q) return ok(c, []);
  return ok(c, await suggestPayload(c.env, q.slice(0, 50)));
});

publicRoutes.get('/books/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const book = await requirePublishedBook(c.env, id);
  const detail = await toBookDetail(c.env, book, { admin: false });
  c.executionCtx.waitUntil(incrementViews(c.env.DB, book.id));
  return ok(c, detail);
});

publicRoutes.get('/books/:id/chapters', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await requirePublishedBook(c.env, id);
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 100, 1, 200);
  const keyword = (c.req.query('q') || '').trim().slice(0, 50);
  const manifest = await readManifest(c.env, id);
  const allChapters = manifest?.chapters || [];
  const matched = keyword
    ? allChapters.filter(chapter => chapter.title.toLowerCase().includes(keyword.toLowerCase()))
    : allChapters;
  const start = (page - 1) * pageSize;
  return ok(c, {
    chapters: matched.slice(start, start + pageSize).map(chapter => ({
      index: chapter.index,
      title: chapter.title,
      chars: chapter.chars
    })),
    total: matched.length,
    chapterCount: allChapters.length,
    page,
    pageSize
  });
});

publicRoutes.get('/books/:id/chapters/:index', async c => {
  const id = c.req.param('id');
  const index = Number(c.req.param('index'));
  if (!id || !Number.isInteger(index) || index < 0) throw new AppError('BAD_REQUEST');
  await requirePublishedBook(c.env, id);
  const chapter = await readChapter(c.env, id, index);
  if (!chapter) throw new AppError('NOT_FOUND', '章节不存在');
  return ok(c, chapter);
});

publicRoutes.get('/books/:id/download', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const enabled = await downloadEnabled(c.env);
  if (!enabled) throw new AppError('DOWNLOAD_DISABLED', '站点暂未开放下载');
  const book = await requirePublishedBook(c.env, id);
  if (!book.file_key) throw new AppError('NOT_FOUND', '原始文件不存在');
  const object = await c.env.MEDIA_PRIVATE.get(book.file_key);
  if (!object) throw new AppError('NOT_FOUND', '原始文件不存在');

  c.executionCtx.waitUntil(incrementDownloads(c.env.DB, book.id));
  const format = book.file_format;
  const ext = format === 'txt' ? 'txt' : format === 'epub' ? 'epub' : 'bin';
  const authorPart = book.author_name
    ? ` - ${book.author_name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)}`
    : '';
  const edition = detectEdition(book.raw_filename, book.title);
  const editionPart = edition ? `（${edition}）` : '';
  const filename = `${book.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'book'}${authorPart}${editionPart}.${ext}`;
  const contentType =
    format === 'txt' ? 'text/plain; charset=utf-8' : format === 'epub' ? 'application/epub+zip' : 'application/octet-stream';

  return new Response(object.body, {
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(object.size),
      'Content-Disposition': `attachment; filename="book.${ext}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
});

publicRoutes.get('/categories', async c => ok(c, await categoriesPayload(c.env)));

publicRoutes.get('/categories/:slug', async c => {
  const slug = c.req.param('slug');
  if (!slug) throw new AppError('BAD_REQUEST');
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 50);
  const payload = await categoryPayload(c.env, slug, page, pageSize);
  if (!payload) throw new AppError('NOT_FOUND');
  return ok(c, payload);
});

publicRoutes.get('/tags', async c => ok(c, await tagsPayload(c.env)));

publicRoutes.get('/tags/:slug', async c => {
  const slug = c.req.param('slug');
  if (!slug) throw new AppError('BAD_REQUEST');
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 50);
  const payload = await tagPayload(c.env, slug, page, pageSize);
  if (!payload) throw new AppError('NOT_FOUND');
  return ok(c, payload);
});

publicRoutes.get('/authors/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const payload = await authorPayload(c.env, id);
  if (!payload) throw new AppError('NOT_FOUND');
  return ok(c, payload);
});

publicRoutes.get('/rank', async c => {
  const type = c.req.query('type') === 'new' ? 'new' : 'hot';
  return ok(c, await rankPayload(c.env, type, 30));
});
