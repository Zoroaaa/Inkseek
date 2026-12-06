import { AppError, normalizeTitleKey, type BookUpdateInput } from '@inkseek/shared';
import type { Env } from '../types';
import type { BookRow } from '../repositories/books';
import {
  getBookRow,
  rowLocks,
  setBookAliases,
  setBooksStatusByIds,
  setBookStatus,
  updateBookCover,
  updateBookRow
} from '../repositories/books';
import { deleteBookSearchBatch } from '../repositories/search-index';
import { ensureAuthor } from '../repositories/authors';
import { selectCoverCandidate } from '../repositories/covers';
import { setBookTagsByName } from '../repositories/taxonomy';
import { removeBookIndex, indexBook } from './index-service';
import { enqueueEnrich, enqueueIndex, enqueueJob, enqueueParse } from './jobs';
import { clearDerived, readManifest } from '../pipelines/derived';
import { uploadCoverBytes } from '../providers/covers';
import { logAudit } from '../repositories/audit';
import { deleteR2Prefix } from '../lib/r2';

export async function publishBook(env: Env, id: string, actorId?: string): Promise<void> {
  const book = await getBookRow(env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  // 没有解析出章节的书发布后前台无法阅读，先拦下来
  const manifest = await readManifest(env, id);
  if (!manifest || !manifest.chapterCount) {
    throw new AppError('BAD_REQUEST', '书籍尚未解析出章节，无法发布；请先重新解析');
  }
  await setBookStatus(env.DB, id, 'published', { publishedAt: Date.now() });
  await indexBook(env, id);
  await logAudit(env.DB, { actorId, action: 'book.publish', targetType: 'book', targetId: id });
}

export async function hideBook(env: Env, id: string, actorId?: string): Promise<void> {
  await setBookStatus(env.DB, id, 'hidden');
  await logAudit(env.DB, { actorId, action: 'book.hide', targetType: 'book', targetId: id });
}

export async function archiveBook(env: Env, id: string, actorId?: string): Promise<void> {
  await setBookStatus(env.DB, id, 'archived');
  await removeBookIndex(env, id);
  await logAudit(env.DB, { actorId, action: 'book.archive', targetType: 'book', targetId: id });
}

/** 批次发布：批量 UPDATE，跳过未解析出章节的书；搜索状态由查询侧过滤，无需逐本重建索引。 */
export async function publishBooksBatch(
  env: Env,
  ids: string[],
  actorId?: string
): Promise<{ published: number; skipped: number }> {
  const published = await setBooksStatusByIds(env.DB, ids, 'published', {
    publishedAt: Date.now(),
    requireChapters: true
  });
  await logAudit(env.DB, {
    actorId,
    action: 'book.publish_batch',
    targetType: 'book',
    detail: { requested: ids.length, published, skipped: ids.length - published }
  });
  return { published, skipped: ids.length - published };
}

/** 批次归档（导入回滚）：批量改状态并清理搜索索引，保留原始数据以便恢复。 */
export async function archiveBooksBatch(
  env: Env,
  ids: string[],
  actorId?: string
): Promise<{ archived: number; skipped: number }> {
  const archived = await setBooksStatusByIds(env.DB, ids, 'archived');
  await deleteBookSearchBatch(env.DB, ids);
  await logAudit(env.DB, {
    actorId,
    action: 'book.archive_batch',
    targetType: 'book',
    detail: { requested: ids.length, archived }
  });
  return { archived, skipped: ids.length - archived };
}

export async function deleteBook(env: Env, id: string, actorId?: string): Promise<void> {
  const book = await getBookRow(env.DB, id);
  if (!book) return;

  // 原文：当前对象 + 按书籍目录清理（inbox/originals/library 三种历史位置）
  if (book.file_key) await env.MEDIA_PRIVATE.delete(book.file_key).catch(() => undefined);
  await deleteR2Prefix(env.MEDIA_PRIVATE, `inbox/${id}/`);
  await deleteR2Prefix(env.MEDIA_PRIVATE, `originals/${id}/`);
  if (book.file_key?.startsWith('library/')) {
    const parts = book.file_key.split('/');
    if (parts[2] === id) await deleteR2Prefix(env.MEDIA_PRIVATE, `library/${parts[1]}/${id}/`);
  }
  // 派生内容（章节分块、清单）
  await deleteR2Prefix(env.MEDIA_PRIVATE, `derived/${id}/`);
  // 封面：整个封面目录，覆盖主封面、候选封面与历史孤儿对象
  await deleteR2Prefix(env.MEDIA_PUBLIC, `covers/${id}/`);

  // D1 关联数据显式清理（不依赖外键级联）
  await env.DB.batch([
    env.DB.prepare('DELETE FROM book_tags WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM book_aliases WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM cover_candidates WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM enrichment_runs WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM import_items WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM book_search WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM ai_audit_findings WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM user_bookshelf WHERE book_id = ?').bind(id),
    env.DB.prepare('DELETE FROM books WHERE id = ?').bind(id)
  ]);
  await logAudit(env.DB, { actorId, action: 'book.delete', targetType: 'book', targetId: id });
}

export async function mergeBooks(env: Env, sourceId: string, targetId: string, actorId?: string): Promise<void> {
  if (sourceId === targetId) throw new AppError('BAD_REQUEST', '不能合并到自己');
  const [source, target] = await Promise.all([getBookRow(env.DB, sourceId), getBookRow(env.DB, targetId)]);
  if (!source || !target) throw new AppError('NOT_FOUND', '待合并的书籍不存在');

  const updates: Record<string, unknown> = {};
  if (!target.description && source.description) updates.description = source.description;
  if (!target.author_id && source.author_id) updates.author_id = source.author_id;
  if (!target.cover_key && source.cover_key) {
    updates.cover_key = source.cover_key;
    updates.cover_source = source.cover_source;
  }
  if (!target.category_id && source.category_id) updates.category_id = source.category_id;
  if (target.serial_status === 'unknown' && source.serial_status !== 'unknown') {
    updates.serial_status = source.serial_status;
  }
  if (!target.first_published_at && source.first_published_at) {
    updates.first_published_at = source.first_published_at;
  }
  if (!target.completed_at && source.completed_at) updates.completed_at = source.completed_at;
  if (Object.keys(updates).length) await updateBookRow(env.DB, target.id, { ...updates, updated_at: Date.now() });

  const aliases = new Set(
    [target.alias_names, source.title]
      .filter(Boolean)
      .flatMap(value => String(value).split('|'))
      .filter(Boolean)
  );
  await setBookAliases(env.DB, target.id, [...aliases]);

  const tags = new Set(
    [target.tag_names, source.tag_names]
      .filter(Boolean)
      .flatMap(value => String(value).split('|'))
      .filter(Boolean)
  );
  await setBookTagsByName(env.DB, target.id, [...tags]);

  await updateBookRow(env.DB, source.id, {
    status: 'archived',
    merged_into: target.id,
    updated_at: Date.now()
  });
  await removeBookIndex(env, source.id);
  await indexBook(env, target.id);
  await logAudit(env.DB, {
    actorId,
    action: 'book.merge',
    targetType: 'book',
    targetId: target.id,
    detail: { sourceId }
  });
}

export async function updateBookManually(
  env: Env,
  id: string,
  input: BookUpdateInput,
  actorId?: string
): Promise<void> {
  const book = await getBookRow(env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  const locks = new Set(rowLocks(book));
  const updates: Record<string, unknown> = { updated_at: Date.now() };

  if (input.title !== undefined) {
    updates.title = input.title;
    updates.normalized_title = normalizeTitleKey(input.title) || input.title;
    locks.add('title');
  }
  if (input.subtitle !== undefined) {
    updates.subtitle = input.subtitle;
    locks.add('subtitle');
  }
  if (input.authorName !== undefined) {
    if (input.authorName && input.authorName.trim()) {
      const author = await ensureAuthor(env.DB, input.authorName.trim());
      updates.author_id = author?.id || null;
    } else {
      updates.author_id = null;
    }
    locks.add('author');
  }
  if (input.description !== undefined) {
    updates.description = input.description;
    locks.add('description');
  }
  if (input.categoryId !== undefined) {
    updates.category_id = input.categoryId;
    locks.add('category');
  }
  if (input.serialStatus !== undefined) {
    updates.serial_status = input.serialStatus;
    locks.add('serial_status');
  }
  if (input.firstPublishedAt !== undefined) {
    updates.first_published_at = input.firstPublishedAt;
    locks.add('first_published_at');
  }
  if (input.completedAt !== undefined) {
    updates.completed_at = input.completedAt;
    locks.add('completed_at');
  }
  if (input.rating !== undefined) updates.rating = input.rating;
  if (input.tags !== undefined) locks.add('tags');
  if (input.metadata !== undefined) {
    const current = (() => {
      try {
        return JSON.parse(book.metadata) as Record<string, unknown>;
      } catch {
        return {};
      }
    })();
    updates.metadata = { ...current, ...input.metadata };
  }
  updates.field_locks = JSON.stringify([...locks]);
  await updateBookRow(env.DB, id, updates);

  if (input.tags !== undefined) await setBookTagsByName(env.DB, id, input.tags);
  await indexBook(env, id);
  await logAudit(env.DB, {
    actorId,
    action: 'book.update',
    targetType: 'book',
    targetId: id,
    detail: { fields: Object.keys(updates) }
  });
}

export async function unlockBookFields(env: Env, id: string, fields: string[] | null): Promise<void> {
  const book = await getBookRow(env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  const locks = fields?.length ? rowLocks(book).filter(field => !fields.includes(field)) : [];
  await updateBookRow(env.DB, id, { field_locks: JSON.stringify(locks), updated_at: Date.now() });
}

export async function reparseBook(env: Env, id: string): Promise<void> {
  const book = await getBookRow(env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  await clearDerived(env, id);
  await updateBookRow(env.DB, id, {
    status: 'imported',
    chapter_count: 0,
    word_count: 0,
    updated_at: Date.now()
  });
  await enqueueParse(env, id);
}

export async function reenrichBook(env: Env, id: string, forceReview = false): Promise<void> {
  const book = await getBookRow(env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  await enqueueEnrich(env, id, { forceReview });
}

export async function selectCover(env: Env, id: string, candidateId: string): Promise<void> {
  const candidate = await selectCoverCandidate(env.DB, id, candidateId);
  if (!candidate) throw new AppError('NOT_FOUND', '封面候选不存在');
  const book = await getBookRow(env.DB, id);
  if (book) {
    const locks = new Set(rowLocks(book));
    locks.add('cover');
    await updateBookRow(env.DB, id, { field_locks: JSON.stringify([...locks]), updated_at: Date.now() });
  }
}

export async function uploadCustomCover(
  env: Env,
  id: string,
  bytes: Uint8Array,
  mime: string
): Promise<void> {
  const book = await getBookRow(env.DB, id);
  if (!book) throw new AppError('NOT_FOUND');
  const key = await uploadCoverBytes(env, id, bytes, mime, 'custom');
  if (!key) throw new AppError('BAD_REQUEST', '封面格式不支持或超过 6MB');
  await updateBookCover(env.DB, id, key, 'custom');
  const locks = new Set(rowLocks(book));
  locks.add('cover');
  await updateBookRow(env.DB, id, { field_locks: JSON.stringify([...locks]), updated_at: Date.now() });
}

export async function reindexAll(env: Env): Promise<void> {
  await enqueueJob(env, 'index', { options: { rebuild: true, afterId: '' } });
}

export type BatchAction = 'publish' | 'hide' | 'archive' | 'delete' | 're-enrich' | 're-parse' | 're-index';

export async function runBatchAction(
  env: Env,
  ids: string[],
  action: BatchAction,
  actorId?: string
): Promise<{ processed: number; failed: Array<{ id: string; error: string }> }> {
  // 发布/归档/隐藏走批量 SQL：一次处理数百本，避免 200 本逐本写 D1 超时
  if (action === 'publish') {
    const result = await publishBooksBatch(env, ids, actorId);
    return { processed: result.published, failed: [] };
  }
  if (action === 'archive') {
    const result = await archiveBooksBatch(env, ids, actorId);
    return { processed: result.archived, failed: [] };
  }
  if (action === 'hide') {
    const processed = await setBooksStatusByIds(env.DB, ids, 'hidden');
    await logAudit(env.DB, {
      actorId,
      action: 'book.batch.hide',
      targetType: 'book',
      detail: { ids, processed }
    });
    return { processed, failed: [] };
  }

  let processed = 0;
  const failed: Array<{ id: string; error: string }> = [];
  for (const id of ids) {
    try {
      switch (action) {
        case 'delete':
          await deleteBook(env, id, actorId);
          break;
        case 're-enrich':
          await reenrichBook(env, id);
          break;
        case 're-parse':
          await reparseBook(env, id);
          break;
        case 're-index':
          await enqueueIndex(env, id);
          break;
      }
      processed += 1;
    } catch (error) {
      failed.push({ id, error: error instanceof Error ? error.message : 'unknown' });
    }
  }
  await logAudit(env.DB, {
    actorId,
    action: `book.batch.${action}`,
    targetType: 'book',
    detail: { ids, processed, failed }
  });
  return { processed, failed };
}

export function bookCoverKeys(book: BookRow, candidates: Array<{ cover_key: string | null }>): string[] {
  return [book.cover_key, ...candidates.map(candidate => candidate.cover_key)].filter(Boolean) as string[];
}
