import type { Env } from '../types';
import type { RawChapter } from './chapterize';
import { countWords } from './chapterize';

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
  const manifestChapters: ChapterManifestItem[] = [];
  const chunks: Array<{ chunk: number; chapters: Array<{ index: number; title: string; content: string }> }> = [];

  chapters.forEach((chapter, index) => {
    const chunk = Math.floor(index / CHUNK_SIZE);
    manifestChapters.push({
      index,
      title: chapter.title,
      chars: chapter.chars,
      chunk,
      start: chapter.start,
      end: chapter.end
    });
    if (!chunks[chunk]) chunks[chunk] = { chunk, chapters: [] };
    chunks[chunk]!.chapters.push({ index, title: chapter.title, content: chapter.content });
  });

  const manifest: ChapterManifest = {
    version: 1,
    bookId,
    totalChars,
    wordCount: wordCount || countWords(chapters.map(chapter => chapter.content).join('\n')),
    chapterCount: chapters.length,
    generatedAt: Date.now(),
    chapters: manifestChapters
  };

  await env.MEDIA_PRIVATE.put(manifestKey(bookId), JSON.stringify(manifest), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' }
  });
  invalidateManifest(bookId);

  // 逐块序列化并按小批量写入：避免一次性构造所有分块的 JSON 字符串导致内存峰值过高
  const WRITE_BATCH = 4;
  for (let index = 0; index < chunks.length; index += WRITE_BATCH) {
    const batch = chunks.slice(index, index + WRITE_BATCH);
    await Promise.all(
      batch.map(chunk =>
        env.MEDIA_PRIVATE.put(chunkKey(bookId, chunk.chunk), JSON.stringify(chunk), {
          httpMetadata: { contentType: 'application/json; charset=utf-8' }
        })
      )
    );
  }
  return manifest;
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
