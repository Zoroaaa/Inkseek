import { AppError, normalizeTitleKey, type FileFormat } from '@inkseek/shared';
import type { Env } from '../types';
import { shortId, uuid } from '../lib/ids';
import { getSettings, settingNumber } from '../repositories/settings';
import { parseFilename } from '../pipelines/filename';
import { ensureAuthor } from '../repositories/authors';
import { createBookRow, findBookByHash } from '../repositories/books';
import { createImportItem, updateImportItem } from '../repositories/imports';
import { enqueueParse } from './jobs';

export function formatFromFilename(filename: string): FileFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.epub')) return 'epub';
  return 'other';
}

export function sanitizeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() || 'book.txt';
  return base
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160) || `book-${shortId(6)}`;
}

/** 上传大小上限来自设置（MB），按格式区分；默认 txt 30 / epub 50 / 其他 100。强制读最新设置，保存后立即生效。 */
export async function maxBytesFor(db: D1Database, format: FileFormat): Promise<number> {
  const settings = await getSettings(db, true);
  const mb =
    format === 'txt'
      ? settingNumber(settings, 'max_upload_txt_mb', 30)
      : format === 'epub'
        ? settingNumber(settings, 'max_upload_epub_mb', 50)
        : settingNumber(settings, 'max_upload_other_mb', 100);
  return Math.max(1, Math.round(mb)) * 1024 * 1024;
}

export async function hashBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface ImportResult {
  duplicate: boolean;
  bookId: string;
  importId: string;
  format: FileFormat;
}

export async function createBookFromBytes(
  env: Env,
  input: {
    filename: string;
    bytes: Uint8Array;
    sourceType: string;
    sourcePath?: string | null;
    sourceMeta?: Record<string, unknown>;
    providedHash?: string;
    batchId?: string | null;
  }
): Promise<ImportResult> {
  const filename = sanitizeFilename(input.filename);
  const format = formatFromFilename(filename);
  const limit = await maxBytesFor(env.DB, format);
  if (input.bytes.byteLength > limit) {
    throw new AppError('BAD_REQUEST', `文件超过 ${Math.round(limit / 1024 / 1024)}MB 限制`);
  }
  const hash = input.providedHash || (await hashBytes(input.bytes));

  const duplicate = await findBookByHash(env.DB, hash);
  if (duplicate) {
    const importItem = await createImportItem(env.DB, {
      bookId: duplicate.id,
      filename,
      sourceType: input.sourceType,
      sourcePath: input.sourcePath,
      fileHash: hash,
      status: 'duplicate',
      evidence: { reason: 'same_hash' },
      batchId: input.batchId
    });
    return { duplicate: true, bookId: duplicate.id, importId: importItem.id, format };
  }

  const parsed = parseFilename(filename);
  const author = parsed.author ? await ensureAuthor(env.DB, parsed.author) : null;
  const id = uuid();
  const slug = shortId(12);
  const key = `inbox/${id}/${filename}`;

  await env.MEDIA_PRIVATE.put(key, input.bytes, {
    httpMetadata: {
      contentType:
        format === 'txt' ? 'text/plain; charset=utf-8' : format === 'epub' ? 'application/epub+zip' : 'application/octet-stream'
    },
    customMetadata: { filename, hash }
  });

  try {
    await createBookRow(env.DB, {
      id,
      slug,
      title: parsed.title,
      normalizedTitle: normalizeTitleKey(parsed.title) || parsed.title,
      authorId: author?.id || null,
      fileKey: key,
      fileFormat: format,
      fileSize: input.bytes.byteLength,
      fileHash: hash,
      rawFilename: filename,
      sourceType: input.sourceType,
      sourcePath: input.sourcePath || null,
      sourceMeta: {
        ...input.sourceMeta,
        parsed,
        originalFilename: filename
      },
      status: 'imported',
      confidence: parsed.confidence,
      serialStatus: parsed.serialStatus
    });
  } catch (error) {
    await env.MEDIA_PRIVATE.delete(key);
    const raced = await findBookByHash(env.DB, hash);
    if (raced) {
      const importItem = await createImportItem(env.DB, {
        bookId: raced.id,
        filename,
        sourceType: input.sourceType,
        sourcePath: input.sourcePath,
        fileHash: hash,
        status: 'duplicate',
        evidence: { reason: 'hash_race' },
        batchId: input.batchId
      });
      return { duplicate: true, bookId: raced.id, importId: importItem.id, format };
    }
    throw error;
  }

  const importItem = await createImportItem(env.DB, {
    bookId: id,
    filename,
    sourceType: input.sourceType,
    sourcePath: input.sourcePath,
    fileHash: hash,
    status: 'pending',
    evidence: { filenameParse: parsed },
    batchId: input.batchId
  });

  try {
    await enqueueParse(env, id);
    await updateImportItem(env.DB, importItem.id, { status: 'queued' });
  } catch (error) {
    console.error('[inkseek] enqueue parse failed', error instanceof Error ? error.message : error);
    await updateImportItem(env.DB, importItem.id, { status: 'failed', error: '任务入队失败，可在后台重试' });
  }

  return { duplicate: false, bookId: id, importId: importItem.id, format };
}
