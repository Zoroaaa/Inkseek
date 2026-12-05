import type { Env } from '../types';
import { maxBytesFor } from './import-service';
import type { BookRow } from '../repositories/books';
import { getBookRow, rowLocks, updateBookRow, updateBookCover } from '../repositories/books';
import { ensureAuthor } from '../repositories/authors';
import { getImportByBookId, updateImportItem } from '../repositories/imports';
import { recordEnrichment } from '../repositories/enrichment';
import { createCoverCandidate } from '../repositories/covers';
import { clearDerived, writeBookDerived } from '../pipelines/derived';
import { parseTxt } from '../pipelines/txt';
import { parseEpub } from '../pipelines/epub';
import { uploadCoverBytes } from '../providers/covers';
import { enqueueEnrich } from './jobs';
import { normalizeTitleKey } from '@inkseek/shared';

async function markParseFailure(env: Env, book: BookRow, message: string): Promise<void> {
  await updateBookRow(env.DB, book.id, { status: 'failed', updated_at: Date.now() });
  const importItem = await getImportByBookId(env.DB, book.id);
  if (importItem) await updateImportItem(env.DB, importItem.id, { status: 'failed', error: message.slice(0, 500) });
  await recordEnrichment(env.DB, {
    bookId: book.id,
    stage: 'parse',
    provider: 'local',
    status: 'error',
    error: message.slice(0, 800)
  });
}

export async function processParseJob(env: Env, bookId: string): Promise<void> {
  const book = await getBookRow(env.DB, bookId);
  if (!book) return;
  // 已合并/归档的任务不再解析，避免把归档书重新写回可见状态
  if (book.merged_into || book.status === 'archived') return;
  if (!book.file_key) {
    await markParseFailure(env, book, '缺少原始文件');
    return;
  }

  const object = await env.MEDIA_PRIVATE.get(book.file_key);
  if (!object) {
    await markParseFailure(env, book, 'R2 中找不到原始文件');
    return;
  }

  try {
    const buffer = new Uint8Array(await object.arrayBuffer());
    const limit = await maxBytesFor(env.DB, book.file_format);
    if (buffer.byteLength > limit) {
      await markParseFailure(env, book, `文件超过 ${Math.round(limit / 1024 / 1024)}MB 限制，未解析`);
      return;
    }

    let chapters: Awaited<ReturnType<typeof parseTxt>>['chapters'] = [];
    let totalChars = 0;
    let wordCount = 0;
    let format = book.file_format;
    let embeddedTitle = '';
    let embeddedAuthor = '';
    let embeddedDescription = '';
    let serialStatus: string | undefined;
    let coverInfo: { key: string } | null = null;

    if (format === 'txt') {
      const parsed = parseTxt(buffer);
      chapters = parsed.chapters;
      totalChars = parsed.totalChars;
      wordCount = parsed.wordCount;
      embeddedTitle = parsed.sniffed.title;
      embeddedAuthor = parsed.sniffed.author;
      embeddedDescription = parsed.sniffed.description;
    } else if (format === 'epub') {
      const parsed = parseEpub(buffer);
      chapters = parsed.chapters;
      totalChars = parsed.totalChars;
      wordCount = parsed.wordCount;
      embeddedTitle = parsed.title;
      embeddedAuthor = parsed.author;
      embeddedDescription = parsed.description;
      if (parsed.cover) {
        const key = await uploadCoverBytes(env, book.id, parsed.cover.bytes, parsed.cover.mime, 'epub');
        if (key) coverInfo = { key };
      }
    } else {
      format = 'other';
    }

    await clearDerived(env, book.id);
    await writeBookDerived(env, book.id, chapters, totalChars, wordCount);

    const locks = rowLocks(book);
    const parsedEvidence = (() => {
      try {
        return JSON.parse(book.source_meta) as { parsed?: { confidence?: number } };
      } catch {
        return {};
      }
    })();
    const filenameConfidence = parsedEvidence.parsed?.confidence ?? book.confidence;

    const updates: Record<string, unknown> = {
      status: book.status === 'hidden' ? 'hidden' : 'parsed',
      word_count: wordCount,
      chapter_count: chapters.length,
      updated_at: Date.now()
    };

    let nextTitle = book.title;
    if (!locks.includes('title')) {
      if (embeddedTitle.length >= 2 && (filenameConfidence < 0.8 || formattedDifferent(book.title, embeddedTitle))) {
        if (embeddedTitle.length <= 120) nextTitle = embeddedTitle;
      } else if (!book.title && embeddedTitle) {
        nextTitle = embeddedTitle;
      }
    }
    if (nextTitle && nextTitle !== book.title) {
      updates.title = nextTitle;
      updates.normalized_title = normalizeTitleKey(nextTitle) || nextTitle;
    }

    if (!locks.includes('author')) {
      const authorName = embeddedAuthor || '';
      if (authorName && (!book.author_name || filenameConfidence < 0.8)) {
        const author = await ensureAuthor(env.DB, authorName);
        if (author) updates.author_id = author.id;
      }
    }

    if (!locks.includes('description') && embeddedDescription && !book.description) {
      updates.description = embeddedDescription.slice(0, 2000);
    }

    if (!locks.includes('serial_status') && serialStatus && serialStatus !== 'unknown') {
      updates.serial_status = serialStatus;
    }

    if (coverInfo) {
      const candidateId = await createCoverCandidate(env.DB, {
        bookId: book.id,
        source: 'epub',
        sourceUrl: null,
        coverKey: coverInfo.key,
        score: 0.95
      });
      void candidateId;
      if (!book.cover_key && !locks.includes('cover')) {
        await updateBookCover(env.DB, book.id, coverInfo.key, 'epub');
        updates.cover_key = coverInfo.key;
        updates.cover_source = 'epub';
      }
    }

    await updateBookRow(env.DB, book.id, updates);

    await recordEnrichment(env.DB, {
      bookId: book.id,
      stage: 'parse',
      provider: 'local',
      result: {
        format,
        chapters: chapters.length,
        wordCount,
        totalChars,
        embeddedTitle,
        embeddedAuthor
      },
      confidence: filenameConfidence,
      status: 'ok'
    });

    const importItem = await getImportByBookId(env.DB, book.id);
    if (importItem) await updateImportItem(env.DB, importItem.id, { status: 'parsed' });

    await enqueueEnrich(env, book.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : '解析失败';
    await markParseFailure(env, book, message);
    throw error;
  }
}

function formattedDifferent(a: string, b: string): boolean {
  return normalizeTitleKey(a) !== normalizeTitleKey(b);
}
