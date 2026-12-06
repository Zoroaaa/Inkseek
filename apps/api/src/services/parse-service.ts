import type { Env } from '../types';
import { maxBytesFor } from './import-service';
import type { BookRow } from '../repositories/books';
import { getBookRow, rowLocks, updateBookRow, updateBookCover } from '../repositories/books';
import { ensureAuthor } from '../repositories/authors';
import { getImportByBookId, updateImportItem } from '../repositories/imports';
import { recordEnrichment } from '../repositories/enrichment';
import { createCoverCandidate } from '../repositories/covers';
import { clearDerived, writeBookDerived } from '../pipelines/derived';
import { decodeText, parseDecodedText } from '../pipelines/txt';
import { parseTxtStreamed } from '../pipelines/txt-stream';
import { parseEpub } from '../pipelines/epub';
import { uploadCoverBytes } from '../providers/covers';
import { enqueueEnrich } from './jobs';
import { getSettings, settingNumber } from '../repositories/settings';
import { normalizeTitleKey, collapseCjkSpaces } from '@inkseek/shared';

/** 流式解析的硬上限，防止异常超大文件无限占用队列时间。 */
const MAX_TXT_PARSE_BYTES = 120 * 1024 * 1024;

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
    const settings = await getSettings(env.DB);
    const streamThresholdMb = Math.min(
      100,
      Math.max(5, Math.round(settingNumber(settings, 'txt_stream_threshold_mb', 20)))
    );
    const streamChunkMb = Math.min(
      60,
      Math.max(4, Math.round(settingNumber(settings, 'txt_stream_chunk_mb', 15)))
    );
    // 先按 R2 对象大小检查限制，避免超限文件也读进内存
    const limit = await maxBytesFor(env.DB, book.file_format);
    if (object.size > limit) {
      await markParseFailure(env, book, `文件超过 ${Math.round(limit / 1024 / 1024)}MB 限制，未解析`);
      return;
    }
    if (book.file_format === 'txt' && object.size > MAX_TXT_PARSE_BYTES) {
      await markParseFailure(
        env,
        book,
        `TXT 超过 ${Math.round(MAX_TXT_PARSE_BYTES / 1024 / 1024)}MB，超出单次解析上限，请拆分后再导入`
      );
      return;
    }

    let chapters: Awaited<ReturnType<typeof parseDecodedText>>['chapters'] = [];
    let chapterCount = 0;
    let derivedWritten = false;
    let totalChars = 0;
    let wordCount = 0;
    let format = book.file_format;
    let embeddedTitle = '';
    let embeddedAuthor = '';
    let embeddedDescription = '';
    let serialStatus: string | undefined;
    let coverInfo: { key: string } | null = null;

    if (format === 'txt') {
      if (object.size > streamThresholdMb * 1024 * 1024) {
        // 大文件：分段读取、增量切章、增量写分块，内存不随文件大小增长
        const streamed = await parseTxtStreamed(
          env,
          book.id,
          book.file_key,
          object.size,
          streamChunkMb * 1024 * 1024
        );
        chapterCount = streamed.chapterCount;
        totalChars = streamed.totalChars;
        wordCount = streamed.wordCount;
        embeddedTitle = streamed.sniffed.title;
        embeddedAuthor = streamed.sniffed.author;
        embeddedDescription = streamed.sniffed.description;
        derivedWritten = true;
      } else {
        let buffer: Uint8Array | null = new Uint8Array(await object.arrayBuffer());
        const decoded = decodeText(buffer);
        // 解码后立即释放原始字节，章节切分时只保留文本与章节内容
        buffer = null;
        const parsed = parseDecodedText(decoded.text, decoded.encoding);
        chapters = parsed.chapters;
        chapterCount = parsed.chapters.length;
        totalChars = parsed.totalChars;
        wordCount = parsed.wordCount;
        embeddedTitle = parsed.sniffed.title;
        embeddedAuthor = parsed.sniffed.author;
        embeddedDescription = parsed.sniffed.description;
      }
    } else if (format === 'epub') {
      const buffer = new Uint8Array(await object.arrayBuffer());
      const parsed = parseEpub(buffer);
      chapters = parsed.chapters;
      chapterCount = parsed.chapters.length;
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

    if (!derivedWritten) {
      await clearDerived(env, book.id);
      await writeBookDerived(env, book.id, chapters, totalChars, wordCount);
    }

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
      chapter_count: chapterCount,
      updated_at: Date.now()
    };

    let nextTitle = book.title;
    if (!locks.includes('title')) {
      const sniffedTitle = collapseCjkSpaces(embeddedTitle);
      if (sniffedTitle.length >= 2 && (filenameConfidence < 0.8 || formattedDifferent(book.title, sniffedTitle))) {
        if (sniffedTitle.length <= 120) nextTitle = sniffedTitle;
      } else if (!book.title && sniffedTitle) {
        nextTitle = sniffedTitle;
      }
    }
    if (nextTitle && nextTitle !== book.title) {
      updates.title = nextTitle;
      updates.normalized_title = normalizeTitleKey(nextTitle) || nextTitle;
    }

    if (!locks.includes('author')) {
      const authorName = collapseCjkSpaces(embeddedAuthor || '');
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
        chapters: chapterCount,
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
