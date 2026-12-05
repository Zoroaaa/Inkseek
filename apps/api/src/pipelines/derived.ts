import type { Env } from '../types';
import type { RawChapter } from './chapterize';

export interface ChapterManifestItem {
  index: number;
  title: string;
  chars: number;
  chunk: number;
  start: number;
  end: number;
}

export interface ChapterManifest {
  version: 1;
  bookId: string;
  totalChars: number;
  wordCount: number;
  chapterCount: number;
  generatedAt: number;
  chapters: ChapterManifestItem[];
}

const CHUNK_SIZE = 50;

/**
 * manifest 在 isolate 内短缓存：阅读器每翻一页都会读目录，避免反复从 R2 拉取。
 * 写入/清理派生数据时主动失效。
 */
const MANIFEST_TTL_MS = 60_000;
const MANIFEST_CACHE_LIMIT = 60;
const manifestCache = new Map<string, { at: number; manifest: ChapterManifest }>();

export function invalidateManifest(bookId: string): void {
  manifestCache.delete(bookId);
}

export function manifestKey(bookId: string): string {
  return `derived/${bookId}/manifest.json`;
}

export function chunkKey(bookId: string, chunk: number): string {
  return `derived/${bookId}/chunk-${String(chunk).padStart(3, '0')}.json`;
}

/** 写入 manifest + 分块章节；正文只进 R2，不进 D1。 */
export async function writeBookDerived(
  env: Env,
  bookId: string,
  chapters: RawChapter[],
  totalChars: number,
  wordCount: number
): Promise<ChapterManifest> {
  const writer = createDerivedWriter(env, bookId);
  for (const chapter of chapters) {
    await writer.addChapter(chapter);
  }
  return writer.finish({ totalChars, wordCount });
}

export interface DerivedWriter {
  addChapter: (chapter: Omit<RawChapter, 'index'>) => Promise<void>;
  finish: (input: { totalChars: number; wordCount: number }) => Promise<ChapterManifest>;
}

/**
 * 增量写入派生数据：章节攒够 50 个就写一个分块，避免大文件把全部章节留在内存。
 */
export function createDerivedWriter(env: Env, bookId: string): DerivedWriter {
  const manifestChapters: ChapterManifestItem[] = [];
  let pending: { chunk: number; chapters: Array<{ index: number; title: string; content: string }> } = {
    chunk: 0,
    chapters: []
  };

  const flush = async (): Promise<void> => {
    if (!pending.chapters.length) return;
    await env.MEDIA_PRIVATE.put(chunkKey(bookId, pending.chunk), JSON.stringify(pending), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' }
    });
    pending = { chunk: pending.chunk + 1, chapters: [] };
  };

  const addChapter = async (chapter: Omit<RawChapter, 'index'>): Promise<void> => {
    const index = manifestChapters.length;
    const chunkIndex = Math.floor(index / CHUNK_SIZE);
    if (chunkIndex !== pending.chunk) await flush();
    pending.chunk = chunkIndex;
    manifestChapters.push({
      index,
      title: chapter.title,
      chars: chapter.chars,
      chunk: chunkIndex,
      start: chapter.start,
      end: chapter.end
    });
    pending.chapters.push({ index, title: chapter.title, content: chapter.content });
    if (pending.chapters.length >= CHUNK_SIZE) await flush();
  };

  const finish = async (input: { totalChars: number; wordCount: number }): Promise<ChapterManifest> => {
    await flush();
    const manifest: ChapterManifest = {
      version: 1,
      bookId,
      totalChars: input.totalChars,
      wordCount: input.wordCount,
      chapterCount: manifestChapters.length,
      generatedAt: Date.now(),
      chapters: manifestChapters
    };
    await env.MEDIA_PRIVATE.put(manifestKey(bookId), JSON.stringify(manifest), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' }
    });
    invalidateManifest(bookId);
    return manifest;
  };

  return { addChapter, finish };
}

export async function readManifest(env: Env, bookId: string): Promise<ChapterManifest | null> {
  const cached = manifestCache.get(bookId);
  if (cached && Date.now() - cached.at < MANIFEST_TTL_MS) {
    // 命中后移到末尾，维持 LRU 顺序
    manifestCache.delete(bookId);
    manifestCache.set(bookId, cached);
    return cached.manifest;
  }

  const object = await env.MEDIA_PRIVATE.get(manifestKey(bookId));
  if (!object) {
    manifestCache.delete(bookId);
    return null;
  }
  try {
    const manifest = (await object.json()) as ChapterManifest;
    manifestCache.set(bookId, { at: Date.now(), manifest });
    if (manifestCache.size > MANIFEST_CACHE_LIMIT) {
      const oldest = manifestCache.keys().next().value;
      if (oldest) manifestCache.delete(oldest);
    }
    return manifest;
  } catch {
    return null;
  }
}

export async function readChapter(
  env: Env,
  bookId: string,
  index: number
): Promise<{ title: string; content: string; prev: number | null; next: number | null } | null> {
  const manifest = await readManifest(env, bookId);
  if (!manifest) return null;
  const item = manifest.chapters[index];
  if (!item) return null;
  const chunkObject = await env.MEDIA_PRIVATE.get(chunkKey(bookId, item.chunk));
  if (!chunkObject) return null;
  const chunk = (await chunkObject.json()) as {
    chapters: Array<{ index: number; title: string; content: string }>;
  };
  const chapter = chunk.chapters.find(entry => entry.index === index);
  if (!chapter) return null;
  return {
    title: chapter.title,
    content: chapter.content,
    prev: index > 0 ? index - 1 : null,
    next: index < manifest.chapters.length - 1 ? index + 1 : null
  };
}

/** 重解析前清掉旧分块，避免章节变少后仍能读到残留内容。 */
export async function clearDerived(env: Env, bookId: string): Promise<void> {
  invalidateManifest(bookId);
  let cursor: string | undefined;
  do {
    const listing = await env.MEDIA_PRIVATE.list({ prefix: `derived/${bookId}/`, cursor });
    const keys = listing.objects.map(object => object.key);
    if (keys.length) await env.MEDIA_PRIVATE.delete(keys);
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);
}
