import { Hono, type Context } from 'hono';
import {
  AppError,
  adminBookQuerySchema,
  adminUserCreateSchema,
  adminUserUpdateSchema,
  batchActionSchema,
  bookUpdateSchema,
  categorySchema,
  mergeSchema,
  reorderCategoriesSchema,
  settingsSchema,
  storageSourceSchema,
  storageSourceUpdateSchema,
  tagSchema
} from '@inkseek/shared';
import type { AppEnv, JobType } from '../types';
import { ok } from '../lib/response';
import { parseJsonBody, parseQuery, parseIntParam } from '../lib/validation';
import { readUpload } from '../lib/upload';
import { authMiddleware } from '../middleware/auth';
import { encryptSecret } from '../lib/crypto';
import { getBookRow, listAdminBooks, listReviewBooks, listReviewBooksPaged, rowToSummary } from '../repositories/books';
import {
  getImportById,
  listBookIdsByBatch,
  listImportBatches,
  listImports,
  updateImportItem
} from '../repositories/imports';
import { getJob, jobHealth, listJobs, retryJob } from '../repositories/jobs';
import { recoverStale, retryDeadJobs, staleBeforeNow } from '../jobs/consumer';
import {
  createCategory,
  createTag,
  deleteCategory,
  deleteTag,
  listCategories,
  listTags,
  mergeTags,
  getAllowedTagVocabulary,
  normalizeLibraryTags,
  reorderCategories,
  updateCategory,
  updateTag
} from '../repositories/taxonomy';
import { getSettings, updateSettings } from '../repositories/settings';
import { getStorageSource, listStorageSources, createStorageSource, updateStorageSource, deleteStorageSource } from '../repositories/sources';
import { updateAuthor } from '../repositories/authors';
import { listAudit, logAudit } from '../repositories/audit';
import { dashboardPayload } from '../services/dashboard-service';
import {
  archiveBook,
  archiveBooksBatch,
  deleteBook,
  hideBook,
  mergeBooks,
  publishBook,
  publishBooksBatch,
  reenrichBook,
  reindexAll,
  reparseBook,
  runBatchAction,
  selectCover,
  unlockBookFields,
  updateBookManually,
  uploadCustomCover
} from '../services/publish-service';
import { createBookFromBytes } from '../services/import-service';
import {
  encryptStorageCredentials,
  testStorageSource
} from '../services/storage-service';
import { toBookDetail } from '../services/book-service';
import { readChapter, readManifest } from '../pipelines/derived';
import { hashPassword } from '../lib/password';
import { uuid } from '../lib/ids';
import {
  countActiveAdmins,
  createUser,
  deleteUserRow,
  deleteUserSessions,
  findUserByEmail,
  findUserById,
  listUsersPaged,
  updateUserAdmin
} from '../repositories/users';
import { enqueueIndex, enqueueOrganize, enqueueOrganizeBook, enqueueParse, enqueueScan, enqueueStorageCleanup } from '../services/jobs';
import { buildStorageOverview } from '../services/storage-organize-service';
import {
  enqueueStorageInventory,
  enqueueStorageOrphanCleanup,
  listStorageInventory
} from '../services/storage-inventory-service';
import { testAiConnection } from '../providers/ai';
import { exportBackup, restoreBackup } from '../services/backup-service';
import { autoEnrichStatus, runAutoEnrich } from '../services/auto-enrich-service';
import { enqueueDataIssueRerun, scanDataIssues } from '../services/data-issue-service';
import {
  createAuditRun,
  enqueueAuditGroupMerge,
  ignoreAuditFinding,
  isAuditGroup,
  listAuditFindings,
  listAuditGroups,
  listAuditRuns,
  mergeAuditFinding
} from '../services/ai-audit-service';

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.use('*', authMiddleware);
adminRoutes.use('*', async (c, next) => {
  const user = c.get('user');
  if (!user || user.role !== 'admin') throw new AppError('FORBIDDEN');
  await next();
});

function actor(c: Context<AppEnv>): string | undefined {
  return c.get('user')?.id;
}

adminRoutes.get('/dashboard', async c => ok(c, await dashboardPayload(c.env)));

adminRoutes.post('/ai/test', async c => {
  const body = (await c.req.json().catch(() => ({}))) as {
    task?: 'filename' | 'classify';
    provider?: 'workers' | 'external';
    model?: string;
    baseUrl?: string;
    apiKey?: string;
  };
  return ok(c, await testAiConnection(c.env, body));
});

adminRoutes.get('/books', async c => {
  const query = parseQuery(c, adminBookQuerySchema);
  const { rows, total } = await listAdminBooks(c.env.DB, {
    q: query.q,
    status: query.status,
    format: query.format,
    category: query.category,
    page: query.page,
    pageSize: query.pageSize,
    sort: query.sort
  });
  return ok(c, {
    items: rows.map(row => ({
      ...rowToSummary(row),
      fileFormat: row.file_format,
      rawFilename: row.raw_filename,
      sourceType: row.source_type
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    hasMore: query.page * query.pageSize < total
  });
});

adminRoutes.get('/review', async c => {
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const minRaw = Number(c.req.query('minConfidence'));
  const maxRaw = Number(c.req.query('maxConfidence'));
  const minConfidence = Number.isFinite(minRaw) ? Math.min(1, Math.max(0, minRaw)) : undefined;
  const maxConfidence = Number.isFinite(maxRaw) ? Math.min(1, Math.max(0, maxRaw)) : undefined;
  const { rows, total } = await listReviewBooksPaged(c.env.DB, { page, pageSize, minConfidence, maxConfidence });
  return ok(c, { items: rows.map(rowToSummary), total, page, pageSize });
});

adminRoutes.get('/books/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const book = await getBookRow(c.env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  return ok(c, await toBookDetail(c.env, book, { admin: true }));
});

adminRoutes.get('/books/:id/chapters', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const book = await getBookRow(c.env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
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

adminRoutes.get('/books/:id/chapters/:index', async c => {
  const id = c.req.param('id');
  const index = Number(c.req.param('index'));
  if (!id || !Number.isInteger(index) || index < 0) throw new AppError('BAD_REQUEST');
  const book = await getBookRow(c.env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  const chapter = await readChapter(c.env, id, index);
  if (!chapter) throw new AppError('NOT_FOUND', '章节不存在');
  return ok(c, chapter);
});

adminRoutes.patch('/books/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const input = await parseJsonBody(c, bookUpdateSchema);
  await updateBookManually(c.env, id, input, actor(c));
  const book = await getBookRow(c.env.DB, id);
  return ok(c, book ? rowToSummary(book) : null);
});

adminRoutes.post('/books/merge', async c => {
  const input = await parseJsonBody(c, mergeSchema);
  await mergeBooks(c.env, input.sourceId, input.targetId, actor(c));
  return ok(c, { merged: true, targetId: input.targetId });
});

adminRoutes.post('/books/batch', async c => {
  const input = await parseJsonBody(c, batchActionSchema);
  const result = await runBatchAction(c.env, input.ids, input.action, actor(c));
  return ok(c, result);
});

adminRoutes.post('/books/:id/publish', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await publishBook(c.env, id, actor(c));
  return ok(c, { published: true });
});

adminRoutes.post('/books/:id/hide', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await hideBook(c.env, id, actor(c));
  return ok(c, { hidden: true });
});

adminRoutes.post('/books/:id/archive', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await archiveBook(c.env, id, actor(c));
  return ok(c, { archived: true });
});

adminRoutes.delete('/books/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await deleteBook(c.env, id, actor(c));
  return ok(c, { deleted: true });
});

adminRoutes.post('/books/:id/re-enrich', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const body = (await c.req.json().catch(() => ({}))) as { forceReview?: boolean };
  await reenrichBook(c.env, id, Boolean(body.forceReview));
  return ok(c, { queued: true });
});

adminRoutes.post('/books/:id/re-parse', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await reparseBook(c.env, id);
  return ok(c, { queued: true });
});

adminRoutes.post('/books/:id/organize', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const book = await getBookRow(c.env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  if (!book.category_id) throw new AppError('BAD_REQUEST', '请先为书籍设置分类，再整理存储目录');
  await enqueueOrganizeBook(c.env, id);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'book.organize', targetType: 'book', targetId: id });
  return ok(c, { queued: true });
});

adminRoutes.post('/books/:id/re-index', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await enqueueIndex(c.env, id);
  return ok(c, { queued: true });
});

adminRoutes.post('/books/:id/unlock', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const body = (await c.req.json().catch(() => ({}))) as { fields?: string[] | null };
  await unlockBookFields(c.env, id, body.fields ?? null);
  return ok(c, { unlocked: true });
});

adminRoutes.post('/books/:id/cover', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const payload = await readUpload(c);
  const mime = payload.mime || c.req.header('content-type') || 'image/jpeg';
  if (!mime.startsWith('image/')) throw new AppError('VALIDATION_ERROR', '封面必须是图片');
  await uploadCustomCover(c.env, id, payload.bytes, mime);
  const book = await getBookRow(c.env.DB, id);
  return ok(c, { coverUrl: book?.cover_key ? `/media/${book.cover_key}` : null });
});

adminRoutes.post('/books/:id/cover/select', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const body = (await c.req.json().catch(() => ({}))) as { candidateId?: string };
  if (!body.candidateId) throw new AppError('VALIDATION_ERROR', '缺少 candidateId');
  await selectCover(c.env, id, body.candidateId);
  return ok(c, { selected: true });
});

adminRoutes.get('/imports', async c => {
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const status = c.req.query('status') || undefined;
  const batchId = c.req.query('batchId') || undefined;
  const q = (c.req.query('q') || '').trim().slice(0, 120) || undefined;
  const { rows, total } = await listImports(c.env.DB, { page, pageSize, status, batchId, q });
  return ok(c, {
    items: rows.map(row => ({
      id: row.id,
      bookId: row.book_id,
      batchId: row.batch_id,
      filename: row.filename,
      sourceType: row.source_type,
      sourcePath: row.source_path,
      status: row.status,
      error: row.error,
      createdAt: row.created_at
    })),
    total,
    page,
    pageSize
  });
});

adminRoutes.post('/import/upload', async c => {
  const payload = await readUpload(c);
  const result = await createBookFromBytes(c.env, {
    filename: payload.filename,
    bytes: payload.bytes,
    providedHash: payload.hash,
    sourceType: 'upload',
    batchId: payload.batchId
  });
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'import.upload',
    targetType: 'book',
    targetId: result.bookId,
    detail: { filename: payload.filename, duplicate: result.duplicate }
  });
  return ok(c, result, 201);
});

adminRoutes.get('/import-batches', async c => {
  const limit = parseIntParam(c.req.query('limit'), 30, 1, 100);
  return ok(c, await listImportBatches(c.env.DB, limit));
});

/** 发布整批：批量更新，跳过尚未解析出章节的书。 */
adminRoutes.post('/import-batches/:id/publish', async c => {
  const batchId = c.req.param('id');
  if (!batchId) throw new AppError('BAD_REQUEST');
  const bookIds = await listBookIdsByBatch(c.env.DB, batchId);
  const result = await publishBooksBatch(c.env, bookIds, actor(c));
  return ok(c, { published: result.published, skipped: result.skipped, failed: [] });
});

/** 归档整批：作为导入回滚，下架但保留数据，可恢复。 */
adminRoutes.post('/import-batches/:id/archive', async c => {
  const batchId = c.req.param('id');
  if (!batchId) throw new AppError('BAD_REQUEST');
  const bookIds = await listBookIdsByBatch(c.env.DB, batchId);
  const result = await archiveBooksBatch(c.env, bookIds, actor(c));
  return ok(c, { archived: result.archived, skipped: result.skipped, failed: [] });
});

/** 重试本批解析失败的书：单次最多 300 本，前端可重复调用直到 remaining 为 0。 */
adminRoutes.post('/import-batches/:id/retry-failed', async c => {
  const batchId = c.req.param('id');
  if (!batchId) throw new AppError('BAD_REQUEST');
  const rows = await c.env.DB.prepare(
    "SELECT id, book_id FROM import_items WHERE batch_id = ? AND status = 'failed' AND book_id IS NOT NULL LIMIT 300"
  )
    .bind(batchId)
    .all<{ id: string; book_id: string }>();
  let queued = 0;
  for (const row of rows.results) {
    try {
      await enqueueParse(c.env, row.book_id);
      await updateImportItem(c.env.DB, row.id, { status: 'queued', error: null });
      queued += 1;
    } catch (error) {
      console.error('[inkseek] retry failed import', row.id, error instanceof Error ? error.message : error);
    }
  }
  const remaining = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM import_items WHERE batch_id = ? AND status = 'failed' AND book_id IS NOT NULL"
  )
    .bind(batchId)
    .first<{ count: number }>();
  return ok(c, { queued, remaining: remaining?.count || 0 });
});

adminRoutes.post('/imports/:id/retry', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const item = await getImportById(c.env.DB, id);
  if (!item || !item.book_id) throw new AppError('NOT_FOUND', '导入记录或关联书籍不存在');
  await enqueueParse(c.env, item.book_id);
  await updateImportItem(c.env.DB, id, { status: 'queued', error: null });
  return ok(c, { queued: true });
});

adminRoutes.delete('/imports/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await c.env.DB.prepare('DELETE FROM import_items WHERE id = ?').bind(id).run();
  return ok(c, { deleted: true });
});

adminRoutes.get('/storage/overview', async c => ok(c, await buildStorageOverview(c.env)));

adminRoutes.get('/storage/inventory', async c => ok(c, await listStorageInventory(c.env)));

adminRoutes.post('/storage/scan', async c => {
  await enqueueStorageInventory(c.env);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'storage.scan', targetType: 'storage' });
  return ok(c, { queued: true });
});

adminRoutes.post('/storage/cleanup-orphans', async c => {
  await enqueueStorageOrphanCleanup(c.env);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'storage.cleanup_orphans', targetType: 'storage' });
  return ok(c, { queued: true });
});

adminRoutes.post('/storage/organize', async c => {
  await enqueueOrganize(c.env, { rebuild: true, afterId: '' });
  await logAudit(c.env.DB, { actorId: actor(c), action: 'storage.organize', targetType: 'storage' });
  return ok(c, { queued: true });
});

adminRoutes.post('/storage/cleanup-archived', async c => {
  await enqueueStorageCleanup(c.env);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'storage.cleanup_archived', targetType: 'storage' });
  return ok(c, { queued: true });
});

adminRoutes.get('/sources', async c => {  const sources = await listStorageSources(c.env.DB);
  return ok(
    c,
    sources.map(source => ({
      id: source.id,
      name: source.name,
      type: source.type,
      endpoint: source.endpoint,
      region: source.region,
      bucket: source.bucket,
      prefix: source.prefix,
      forcePathStyle: source.force_path_style === 1,
      enabled: source.enabled === 1,
      lastScanAt: source.last_scan_at,
      lastError: source.last_error,
      createdAt: source.created_at
    }))
  );
});

adminRoutes.post('/sources', async c => {
  const input = await parseJsonBody(c, storageSourceSchema);
  const encrypted = await encryptStorageCredentials(c.env, input.accessKey, input.secretKey);
  const id = await createStorageSource(c.env.DB, {
    name: input.name,
    type: input.type,
    endpoint: input.endpoint,
    region: input.region,
    bucket: input.bucket,
    prefix: input.prefix,
    accessKeyEnc: encrypted.accessKeyEnc,
    secretKeyEnc: encrypted.secretKeyEnc,
    forcePathStyle: input.forcePathStyle,
    enabled: input.enabled
  });
  await logAudit(c.env.DB, { actorId: actor(c), action: 'source.create', targetType: 'source', targetId: id });
  return ok(c, { id }, 201);
});

adminRoutes.patch('/sources/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const input = await parseJsonBody(c, storageSourceUpdateSchema);
  let accessKeyEnc: string | undefined;
  let secretKeyEnc: string | undefined;
  if (input.accessKey || input.secretKey) {
    if (!input.accessKey || !input.secretKey) throw new AppError('VALIDATION_ERROR', '修改密钥时需同时提供 AccessKey 与 SecretKey');
    const encrypted = await encryptStorageCredentials(c.env, input.accessKey, input.secretKey);
    accessKeyEnc = encrypted.accessKeyEnc;
    secretKeyEnc = encrypted.secretKeyEnc;
  }
  await updateStorageSource(c.env.DB, id, {
    name: input.name,
    endpoint: input.endpoint,
    region: input.region,
    bucket: input.bucket,
    prefix: input.prefix,
    accessKeyEnc,
    secretKeyEnc,
    forcePathStyle: input.forcePathStyle,
    enabled: input.enabled
  });
  await logAudit(c.env.DB, { actorId: actor(c), action: 'source.update', targetType: 'source', targetId: id });
  return ok(c, { updated: true });
});

adminRoutes.delete('/sources/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await deleteStorageSource(c.env.DB, id);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'source.delete', targetType: 'source', targetId: id });
  return ok(c, { deleted: true });
});

adminRoutes.post('/sources/:id/test', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const source = await getStorageSource(c.env.DB, id);
  if (!source) throw new AppError('NOT_FOUND');
  return ok(c, await testStorageSource(c.env, source));
});

adminRoutes.post('/sources/:id/scan', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const source = await getStorageSource(c.env.DB, id);
  if (!source) throw new AppError('NOT_FOUND');
  const restart = c.req.query('restart') === '1';
  const cursor = restart ? null : source.scan_cursor;
  await enqueueScan(c.env, id, cursor);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'source.scan', targetType: 'source', targetId: id });
  return ok(c, { queued: true });
});

adminRoutes.get('/categories', async c => {
  const rows = await listCategories(c.env.DB, false);
  // 书籍管理的分类筛选需要把「无分类」和「未分类」合并成一个带数量的选项
  if (c.req.query('include') !== 'uncategorized') return ok(c, rows);
  const count = await c.env.DB.prepare(
    `SELECT COUNT(*) AS count FROM books b
     LEFT JOIN categories c ON c.id = b.category_id
     WHERE b.category_id IS NULL OR c.slug = 'weifenlei'`
  ).first<{ count: number }>();
  return ok(c, { categories: rows, uncategorizedCount: count?.count ?? 0 });
});

adminRoutes.post('/categories/reorder', async c => {
  const input = await parseJsonBody(c, reorderCategoriesSchema);
  await reorderCategories(c.env.DB, input.ids);
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'category.reorder',
    targetType: 'category',
    detail: { ids: input.ids }
  });
  return ok(c, { reordered: input.ids.length });
});

adminRoutes.post('/categories', async c => {
  const input = await parseJsonBody(c, categorySchema);
  const category = await createCategory(c.env.DB, input);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'category.create', targetType: 'category', targetId: category.id });
  return ok(c, category, 201);
});

adminRoutes.patch('/categories/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const input = await parseJsonBody(c, categorySchema.partial());
  await updateCategory(c.env.DB, id, input);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'category.update', targetType: 'category', targetId: id });
  return ok(c, { updated: true });
});

adminRoutes.delete('/categories/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await deleteCategory(c.env.DB, id);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'category.delete', targetType: 'category', targetId: id });
  return ok(c, { deleted: true });
});

adminRoutes.get('/tags', async c => ok(c, await listTags(c.env.DB, 500, false)));

adminRoutes.post('/tags', async c => {
  const input = await parseJsonBody(c, tagSchema);
  const allowed = await getAllowedTagVocabulary(c.env.DB);
  if (!allowed.includes(input.name.trim())) {
    throw new AppError('VALIDATION_ERROR', '标签必须在系统配置的内置标签范围内（可在设置中调整标签清单）');
  }
  const tag = await createTag(c.env.DB, input);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'tag.create', targetType: 'tag', targetId: tag.id });
  return ok(c, tag, 201);
});

adminRoutes.post('/tags/normalize', async c => {
  const result = await normalizeLibraryTags(c.env.DB);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'tag.normalize', detail: result });
  return ok(c, result);
});

adminRoutes.patch('/tags/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const input = await parseJsonBody(c, tagSchema.partial());
  if (input.name !== undefined) {
    const allowed = await getAllowedTagVocabulary(c.env.DB);
    if (!allowed.includes(input.name.trim())) {
      throw new AppError('VALIDATION_ERROR', '标签必须在系统配置的内置标签范围内（可在设置中调整标签清单）');
    }
  }
  await updateTag(c.env.DB, id, input);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'tag.update', targetType: 'tag', targetId: id });
  return ok(c, { updated: true });
});

adminRoutes.delete('/tags/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await deleteTag(c.env.DB, id);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'tag.delete', targetType: 'tag', targetId: id });
  return ok(c, { deleted: true });
});

adminRoutes.post('/tags/merge', async c => {
  const input = await parseJsonBody(c, mergeSchema);
  await mergeTags(c.env.DB, input.sourceId, input.targetId);
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'tag.merge',
    targetType: 'tag',
    targetId: input.targetId,
    detail: { sourceId: input.sourceId }
  });
  return ok(c, { merged: true });
});

adminRoutes.patch('/authors/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const body = (await c.req.json().catch(() => ({}))) as { name?: string; bio?: string | null; aliases?: string[] };
  await updateAuthor(c.env.DB, id, body);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'author.update', targetType: 'author', targetId: id });
  return ok(c, { updated: true });
});

adminRoutes.get('/backup/export', async c => {
  const payload = await exportBackup(c.env);
  return new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="inkseek-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      'Cache-Control': 'no-store'
    }
  });
});

adminRoutes.post('/backup/restore', async c => {
  const length = Number(c.req.header('content-length') || 0);
  if (length > 30 * 1024 * 1024) throw new AppError('BAD_REQUEST', '备份文件过大（上限 30MB）');
  const body = await c.req.json().catch(() => null);
  if (!body) throw new AppError('VALIDATION_ERROR', '请求体必须是合法 JSON');
  let result;
  try {
    result = await restoreBackup(c.env, body);
  } catch (error) {
    throw new AppError('VALIDATION_ERROR', error instanceof Error ? error.message : '备份恢复失败');
  }
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'backup.restore',
    targetType: 'backup',
    detail: result.restored
  });
  return ok(c, result);
});

adminRoutes.get('/auto-enrich/status', async c => ok(c, await autoEnrichStatus(c.env)));

adminRoutes.post('/auto-enrich/run-now', async c => {
  const result = await runAutoEnrich(c.env, true);
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'auto_enrich.run_now',
    targetType: 'schedule',
    detail: { scheduled: result.scheduled }
  });
  return ok(c, result);
});

adminRoutes.post('/ai-audit/run', async c => {
  const runId = await createAuditRun(c.env);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'ai_audit.run', targetType: 'ai_audit', targetId: runId });
  return ok(c, { runId }, 201);
});

adminRoutes.get('/ai-audit/runs', async c => ok(c, await listAuditRuns(c.env)));

adminRoutes.get('/ai-audit/findings', async c => {
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const status = c.req.query('status') || undefined;
  const group = c.req.query('group') || undefined;
  return ok(c, await listAuditFindings(c.env, { page, pageSize, status, group }));
});

adminRoutes.post('/ai-audit/findings/:id/merge', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const body = (await c.req.json().catch(() => ({}))) as { keepId?: string };
  if (!body.keepId) throw new AppError('VALIDATION_ERROR', '缺少 keepId');
  const result = await mergeAuditFinding(c.env, id, body.keepId, actor(c));
  return ok(c, result);
});

adminRoutes.post('/ai-audit/findings/:id/ignore', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  await ignoreAuditFinding(c.env, id);
  return ok(c, { ignored: true });
});

adminRoutes.get('/ai-audit/groups', async c => ok(c, await listAuditGroups(c.env)));

adminRoutes.post('/ai-audit/groups/:group/merge', async c => {
  const group = c.req.param('group');
  if (!group || !isAuditGroup(group)) throw new AppError('BAD_REQUEST', '未知的整理分组');
  await enqueueAuditGroupMerge(c.env, group);
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'ai_audit.group_merge',
    targetType: 'ai_audit',
    targetId: group
  });
  return ok(c, { queued: true });
});

adminRoutes.get('/health', async c => {
  const staleBefore = await staleBeforeNow(c.env);
  return ok(c, await jobHealth(c.env.DB, staleBefore));
});

adminRoutes.post('/data-issues/rerun', async c => {
  const body = (await c.req.json().catch(() => ({}))) as { rule?: string };
  const result = await enqueueDataIssueRerun(c.env, body.rule);
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'data_issue.rerun',
    targetType: 'data_issue',
    detail: {
      rule: result.rule,
      action: result.action,
      total: result.total,
      queued: result.queued,
      jobs: result.jobs,
      remaining: result.remaining,
      skipped: result.skipped
    }
  });
  return ok(c, result);
});

adminRoutes.get('/data-issues', async c => {
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const rule = c.req.query('rule') || undefined;
  try {
    return ok(c, await scanDataIssues(c.env, { rule, page, pageSize }));
  } catch (error) {
    console.error('[inkseek] data issues scan failed', error);
    const detail = error instanceof Error ? error.message : String(error);
    throw new AppError('INTERNAL_ERROR', `问题数据扫描失败：${detail.slice(0, 300)}`);
  }
});

adminRoutes.get('/jobs', async c => {
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const staleBefore = await staleBeforeNow(c.env);
  const { rows, total } = await listJobs(c.env.DB, {
    page,
    pageSize,
    status: c.req.query('status') || undefined,
    type: c.req.query('type') || undefined,
    staleBefore
  });

  const bookIds = [
    ...new Set(
      rows
        .map(job => {
          try {
            const payload = JSON.parse(job.payload) as { bookId?: unknown };
            return typeof payload.bookId === 'string' ? payload.bookId : '';
          } catch {
            return '';
          }
        })
        .filter(Boolean)
    )
  ];
  const titles = new Map<string, string>();
  if (bookIds.length) {
    const placeholders = bookIds.map(() => '?').join(', ');
    const books = await c.env.DB.prepare(`SELECT id, title FROM books WHERE id IN (${placeholders})`)
      .bind(...bookIds)
      .all<{ id: string; title: string }>();
    for (const book of books.results) titles.set(book.id, book.title);
  }

  return ok(c, {
    items: rows.map(job => {
      let bookId: string | null = null;
      try {
        const payload = JSON.parse(job.payload) as { bookId?: unknown };
        bookId = typeof payload.bookId === 'string' ? payload.bookId : null;
      } catch {
        bookId = null;
      }
      return {
        id: job.id,
        type: job.type,
        status: job.status,
        stale: job.status === 'running' && (job.updated_at ?? job.started_at ?? 0) < staleBefore,
        attempts: job.attempts,
        maxAttempts: job.max_attempts,
        lastError: job.last_error,
        bookId,
        bookTitle: bookId ? titles.get(bookId) || null : null,
        createdAt: job.created_at,
        startedAt: job.started_at,
        finishedAt: job.finished_at
      };
    }),
    total,
    page,
    pageSize
  });
});

adminRoutes.post('/jobs/recover-stale', async c => {
  const result = await recoverStale(c.env);
  return ok(c, result);
});

adminRoutes.post('/jobs/retry-dead', async c => {
  const result = await retryDeadJobs(c.env);
  return ok(c, result);
});

adminRoutes.post('/jobs/:id/retry', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const job = await getJob(c.env.DB, id);
  if (!job) throw new AppError('NOT_FOUND');
  await retryJob(c.env.DB, id);
  const payload = JSON.parse(job.payload) as Record<string, unknown>;
  await c.env.JOBS.send({ jobId: job.id, type: job.type as JobType, ...payload });
  return ok(c, { queued: true });
});

adminRoutes.get('/settings', async c => {
  const settings = await getSettings(c.env.DB, true);
  return ok(c, {
    ...settings,
    ai_external_api_key: '',
    ai_external_api_key_configured: Boolean(settings.ai_external_api_key)
  });
});

adminRoutes.put('/settings', async c => {
  const input = await parseJsonBody(c, settingsSchema);
  const patch: Record<string, string> = {};
  const keys = [
    'site_name',
    'site_description',
    'announcement',
    'media_base_url',
    'ai_provider',
    'ai_model',
    'ai_external_base_url',
    'ai_external_model',
    'ai_filename_provider',
    'ai_filename_model',
    'ai_classify_provider',
    'ai_classify_model',
    'ai_filename_prompt',
    'ai_classify_prompt',
    'ai_opening_prompt',
    'metadata_providers',
    'search_mode',
    'open_api_enabled',
    'open_api_key',
    'cors_origins'
  ] as const;
  for (const key of keys) {
    const value = input[key];
    if (value !== undefined) patch[key] = String(value);
  }
  if (input.download_enabled !== undefined) patch.download_enabled = input.download_enabled ? 'true' : 'false';
  if (input.auto_publish_threshold !== undefined) patch.auto_publish_threshold = String(input.auto_publish_threshold);
  if (input.ai_temperature !== undefined) patch.ai_temperature = String(input.ai_temperature);
  if (input.ai_filename_max_tokens !== undefined) patch.ai_filename_max_tokens = String(input.ai_filename_max_tokens);
  if (input.ai_classify_max_tokens !== undefined) patch.ai_classify_max_tokens = String(input.ai_classify_max_tokens);
  if (input.ai_opening_chars !== undefined) patch.ai_opening_chars = String(input.ai_opening_chars);
  if (input.ai_tag_vocabulary !== undefined) patch.ai_tag_vocabulary = input.ai_tag_vocabulary;
  if (input.max_upload_txt_mb !== undefined) patch.max_upload_txt_mb = String(input.max_upload_txt_mb);
  if (input.max_upload_epub_mb !== undefined) patch.max_upload_epub_mb = String(input.max_upload_epub_mb);
  if (input.max_upload_other_mb !== undefined) patch.max_upload_other_mb = String(input.max_upload_other_mb);
  if (input.import_upload_concurrency !== undefined) {
    patch.import_upload_concurrency = String(input.import_upload_concurrency);
  }
  if (input.txt_stream_threshold_mb !== undefined) {
    patch.txt_stream_threshold_mb = String(input.txt_stream_threshold_mb);
  }
  if (input.txt_stream_chunk_mb !== undefined) {
    patch.txt_stream_chunk_mb = String(input.txt_stream_chunk_mb);
  }
  if (input.auto_enrich_enabled !== undefined) {
    patch.auto_enrich_enabled = input.auto_enrich_enabled ? 'true' : 'false';
  }
  if (input.auto_enrich_interval_minutes !== undefined) {
    patch.auto_enrich_interval_minutes = String(input.auto_enrich_interval_minutes);
  }
  if (input.auto_enrich_batch_size !== undefined) {
    patch.auto_enrich_batch_size = String(input.auto_enrich_batch_size);
  }
  if (input.job_stale_minutes !== undefined) {
    patch.job_stale_minutes = String(input.job_stale_minutes);
  }
  if (input.ai_audit_use_ai !== undefined) {
    patch.ai_audit_use_ai = input.ai_audit_use_ai ? 'true' : 'false';
  }
  if (input.ai_audit_batch_size !== undefined) {
    patch.ai_audit_batch_size = String(input.ai_audit_batch_size);
  }
  if (input.metadata_browser_fallback !== undefined) {
    patch.metadata_browser_fallback = input.metadata_browser_fallback ? 'true' : 'false';
  }
  if (input.open_api_rate_limit !== undefined) {
    patch.open_api_rate_limit = String(input.open_api_rate_limit);
  }
  if (input.alert_webhook_url !== undefined) patch.alert_webhook_url = input.alert_webhook_url;
  if (input.metadata_browser_concurrency !== undefined) {
    patch.metadata_browser_concurrency = String(input.metadata_browser_concurrency);
  }
  if (input.metadata_browser_wait_ms !== undefined) {
    patch.metadata_browser_wait_ms = String(input.metadata_browser_wait_ms);
  }
  if (input.organize_by_category !== undefined) {
    patch.organize_by_category = input.organize_by_category ? 'true' : 'false';
  }
  if (input.allow_registration !== undefined) {
    patch.allow_registration = input.allow_registration ? 'true' : 'false';
  }
  if (input.ai_external_api_key !== undefined) {
    if (!input.ai_external_api_key) {
      patch.ai_external_api_key = '';
    } else {
      if (!c.env.CREDENTIALS_KEY) throw new AppError('SERVICE_UNAVAILABLE', '未配置 CREDENTIALS_KEY');
      patch.ai_external_api_key = `enc:${await encryptSecret(input.ai_external_api_key, c.env.CREDENTIALS_KEY)}`;
    }
  }
  await updateSettings(c.env.DB, patch);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'settings.update', detail: { keys: Object.keys(patch) } });
  return ok(c, { updated: true });
});

adminRoutes.get('/audit', async c => {
  const page = parseIntParam(c.req.query('page'), 1, 1, 1_000_000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const { rows, total } = await listAudit(c.env.DB, { page, pageSize });
  return ok(c, { items: rows, total, page, pageSize });
});

adminRoutes.get('/users', async c => {
  const q = (c.req.query('q') || '').trim();
  const role = (c.req.query('role') || '').trim();
  const status = (c.req.query('status') || '').trim();
  const page = parseIntParam(c.req.query('page'), 1, 1, 10000);
  const pageSize = parseIntParam(c.req.query('pageSize'), 20, 1, 100);
  const { rows, total } = await listUsersPaged(c.env.DB, { q, role, status, page, pageSize });
  return ok(c, {
    items: rows.map(row => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      status: row.status,
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    })),
    total,
    page,
    pageSize,
    hasMore: page * pageSize < total
  });
});

adminRoutes.post('/users', async c => {
  const input = await parseJsonBody(c, adminUserCreateSchema);
  const existing = await findUserByEmail(c.env.DB, input.email);
  if (existing) throw new AppError('CONFLICT', '该邮箱已存在');
  const now = Date.now();
  const id = uuid();
  await createUser(c.env.DB, {
    id,
    email: input.email,
    displayName: input.displayName || input.email.split('@')[0] || null,
    passwordHash: await hashPassword(input.password),
    role: input.role,
    status: input.status,
    timestamp: now
  });
  await logAudit(c.env.DB, {
    actorId: actor(c),
    action: 'user.create',
    targetType: 'user',
    targetId: id,
    detail: { email: input.email, role: input.role }
  });
  return ok(c, { id }, 201);
});

adminRoutes.patch('/users/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  const input = await parseJsonBody(c, adminUserUpdateSchema);
  const target = await findUserById(c.env.DB, id);
  if (!target) throw new AppError('NOT_FOUND');

  const currentActor = actor(c);
  if (id === currentActor && (input.role === 'user' || input.status === 'disabled')) {
    throw new AppError('BAD_REQUEST', '不能降级或禁用当前登录的管理员账号');
  }
  const willLoseAdmin =
    target.role === 'admin' &&
    target.status === 'active' &&
    ((input.role !== undefined && input.role !== 'admin') ||
      (input.status !== undefined && input.status !== 'active'));
  if (willLoseAdmin && (await countActiveAdmins(c.env.DB)) <= 1) {
    throw new AppError('BAD_REQUEST', '至少需要保留一个启用状态的管理员账号');
  }

  await updateUserAdmin(c.env.DB, id, {
    displayName: input.displayName,
    role: input.role,
    status: input.status,
    passwordHash: input.password ? await hashPassword(input.password) : undefined
  });
  if (input.status === 'disabled' || input.password) {
    await deleteUserSessions(c.env.DB, id);
  }
  await logAudit(c.env.DB, {
    actorId: currentActor,
    action: 'user.update',
    targetType: 'user',
    targetId: id,
    detail: { role: input.role, status: input.status, passwordReset: Boolean(input.password) }
  });
  return ok(c, { updated: true });
});

adminRoutes.delete('/users/:id', async c => {
  const id = c.req.param('id');
  if (!id) throw new AppError('BAD_REQUEST');
  if (id === actor(c)) throw new AppError('BAD_REQUEST', '不能删除当前登录的管理员账号');
  const target = await findUserById(c.env.DB, id);
  if (!target) throw new AppError('NOT_FOUND');
  if (target.role === 'admin' && target.status === 'active' && (await countActiveAdmins(c.env.DB)) <= 1) {
    throw new AppError('BAD_REQUEST', '至少需要保留一个启用状态的管理员账号');
  }
  await deleteUserRow(c.env.DB, id);
  await logAudit(c.env.DB, { actorId: actor(c), action: 'user.delete', targetType: 'user', targetId: id });
  return ok(c, { deleted: true });
});

adminRoutes.post('/search/rebuild', async c => {
  await reindexAll(c.env);
  return ok(c, { queued: true });
});
