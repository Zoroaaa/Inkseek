export interface RawChapter {
  index: number;
  title: string;
  content: string;
  chars: number;
  start: number;
  end: number;
}

export interface ChapterizeResult {
  chapters: RawChapter[];
  totalChars: number;
  wordCount: number;
  strategy: 'headings' | 'sections' | 'chunks';
}

const HEADING_RE =
  /^\s{0,8}((?:正文\s*)?第[0-9零〇一二三四五六七八九十百千万两]+[章回节卷集部篇][^\n]{0,40}|(?:序章|楔子|引子|前言|后记|尾声|番外)[^\n]{0,40})\s*$/;

const MAX_CHAPTERS = 5000;
const FALLBACK_CHUNK_CHARS = 5000;

/** 逐字符统计，避免为几十 MB 的正文创建巨型 match 数组。 */
export function countWords(text: string): number {
  let cjk = 0;
  let latinWords = 0;
  let inLatin = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code >= 0x3400 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff)) {
      cjk += 1;
      inLatin = false;
      continue;
    }
    const isLatin =
      (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
    if (isLatin) {
      if (!inLatin) latinWords += 1;
      inLatin = true;
    } else {
      inLatin = false;
    }
  }
  return cjk + latinWords;
}

function pushChapter(chapters: RawChapter[], title: string, content: string, start: number, end: number): void {
  const trimmed = content.replace(/^\s+|\s+$/g, '');
  if (!trimmed) return;
  chapters.push({
    index: chapters.length,
    title: title.replace(/\s+/g, ' ').trim().slice(0, 80) || `第${chapters.length + 1}章`,
    content: trimmed,
    chars: trimmed.length,
    start,
    end
  });
}

function nextLine(text: string, start: number): { line: string; end: number; next: number } {
  let end = text.indexOf('\n', start);
  if (end === -1) end = text.length;
  let line = text.slice(start, end);
  if (line.endsWith('\r')) line = line.slice(0, -1);
  return { line, end, next: end < text.length ? end + 1 : end + 1 };
}

function fallbackSections(text: string): RawChapter[] {
  const chapters: RawChapter[] = [];
  let buffer: string[] = [];
  let bufferChars = 0;
  let bufferStart = 0;
  let cursor = 0;

  const flush = (end: number) => {
    if (!buffer.length) return;
    pushChapter(chapters, `第${chapters.length + 1}节`, buffer.join('\n'), bufferStart, end);
    buffer = [];
    bufferChars = 0;
  };

  while (cursor <= text.length) {
    const { line, end, next } = nextLine(text, cursor);
    if (!buffer.length) bufferStart = cursor;
    buffer.push(line.replace(/\u3000/g, ' '));
    bufferChars += line.length + 1;
    if (bufferChars >= FALLBACK_CHUNK_CHARS) flush(end + 1);
    if (end === text.length) break;
    cursor = next;
  }
  flush(text.length);
  return chapters;
}

/**
 * 章节切分：识别常见“第X章/回/卷/节”标题；识别不到时按 5000 字切节。
 * 不追求完美目录，保证阅读器始终有可翻页的稳定结构。
 * 逐行扫描原始字符串，避免 split('\n') 和整书 replace 带来的内存峰值。
 */
export function chapterize(rawText: string): ChapterizeResult {
  const text = rawText;
  if (!text) return { chapters: [], totalChars: 0, wordCount: 0, strategy: 'chunks' };

  const chapters: RawChapter[] = [];
  let currentTitle = '';
  let currentStart = 0;
  let buffer: string[] = [];
  let headingCount = 0;
  let cursor = 0;

  const flush = (end: number) => {
    if (!buffer.length) return;
    const content = buffer.join('\n');
    pushChapter(chapters, currentTitle || '前言', content, currentStart, end);
    buffer = [];
  };

  while (cursor <= text.length) {
    const { line, end, next } = nextLine(text, cursor);
    // 只有短行才可能是章节标题；避免对超长正文行做 trim 复制
    const trimmed = line.length <= 100 ? line.trim() : '';
    const headingMatch = trimmed && trimmed.length <= 60 ? HEADING_RE.exec(trimmed) : null;

    if (headingMatch?.[1]) {
      if (headingCount === 0 && buffer.length) {
        let preambleChars = 0;
        for (const entry of buffer) preambleChars += entry.length + 1;
        // 第一章之前的版权/简介：内容较多才单独成章
        if (preambleChars >= 300) {
          flush(cursor);
          currentTitle = '前言';
          currentStart = cursor;
          buffer = [];
        }
      }
      if (headingCount > 0) flush(cursor);
      headingCount += 1;
      currentTitle = headingMatch[1].trim();
      currentStart = cursor;
      buffer = [];
    } else {
      buffer.push(line.replace(/\u3000/g, ' '));
    }

    if (end === text.length) break;
    cursor = next;
  }
  flush(text.length);

  if (headingCount < 2 && text.length > 12_000) {
    const sections = fallbackSections(text);
    return {
      chapters: sections.slice(0, MAX_CHAPTERS),
      totalChars: text.length,
      wordCount: countWords(text),
      strategy: 'sections'
    };
  }

  if (!chapters.length) {
    const sections = fallbackSections(text);
    return {
      chapters: sections.slice(0, MAX_CHAPTERS),
      totalChars: text.length,
      wordCount: countWords(text),
      strategy: 'chunks'
    };
  }

  return {
    chapters: chapters.slice(0, MAX_CHAPTERS),
    totalChars: text.length,
    wordCount: countWords(text),
    strategy: 'headings'
  };
}

export type ChapterDraft = Omit<RawChapter, 'index'>;

export interface ChapterStreamSummary {
  chapterCount: number;
  totalChars: number;
  wordCount: number;
  strategy: 'headings' | 'sections' | 'chunks';
}

/**
 * 流式章节切分：按解码后的文本片段逐行扫描，遇到章节边界立即回调。
 * 用于大文件分段读取，避免把整本书和全部章节同时留在内存里。
 */
export function createChapterStream(
  onChapter: (chapter: ChapterDraft) => Promise<void>,
  options: { maxChapters?: number; fallbackChunkChars?: number; maxChapterChars?: number } = {}
): { push: (text: string) => Promise<void>; finish: () => Promise<ChapterStreamSummary> } {
  const maxChapters = options.maxChapters ?? MAX_CHAPTERS;
  const fallbackChunkChars = options.fallbackChunkChars ?? FALLBACK_CHUNK_CHARS;
  const maxChapterChars = options.maxChapterChars ?? 200_000;

  let cursor = 0;
  let buffer: string[] = [];
  let bufferChars = 0;
  let bufferStart = 0;
  let chapterStart = 0;
  let currentTitle = '';
  let headingCount = 0;
  let totalChars = 0;
  let wordCount = 0;
  let emitted = 0;

  async function emit(title: string, end: number): Promise<void> {
    if (!buffer.length) return;
    const content = buffer.join('\n');
    const trimmed = content.replace(/^\s+|\s+$/g, '');
    buffer = [];
    bufferChars = 0;
    if (!trimmed) return;
    wordCount += countWords(trimmed);
    if (emitted >= maxChapters) return;
    emitted += 1;
    await onChapter({
      title: title.replace(/\s+/g, ' ').trim().slice(0, 80) || `第${emitted}章`,
      content: trimmed,
      chars: trimmed.length,
      start: currentTitle ? chapterStart : bufferStart,
      end
    });
  }

  async function push(text: string): Promise<void> {
    totalChars += text.length;
    let lineStart = 0;
    while (lineStart < text.length) {
      let lineEnd = text.indexOf('\n', lineStart);
      if (lineEnd === -1) lineEnd = text.length;
      let line = text.slice(lineStart, lineEnd);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      const globalStart = cursor + lineStart;
      const trimmed = line.length <= 100 ? line.trim() : '';
      const headingMatch = trimmed && trimmed.length <= 60 ? HEADING_RE.exec(trimmed) : null;

      if (headingMatch?.[1]) {
        if (headingCount === 0 && buffer.length && bufferChars >= 300) {
          await emit('前言', globalStart);
        } else if (headingCount > 0) {
          await emit(currentTitle || '前言', globalStart);
        }
        headingCount += 1;
        currentTitle = headingMatch[1].trim();
        chapterStart = globalStart;
        buffer = [];
        bufferChars = 0;
      } else {
        if (!buffer.length) bufferStart = globalStart;
        buffer.push(line.replace(/\u3000/g, ' '));
        bufferChars += line.length + 1;
        if (headingCount === 0 && bufferChars >= fallbackChunkChars) {
          await emit(`第${emitted + 1}节`, globalStart + line.length + 1);
          currentTitle = '';
        } else if (bufferChars >= maxChapterChars) {
          await emit(currentTitle || '前言', globalStart + line.length + 1);
          currentTitle = '';
        }
      }

      if (lineEnd === text.length) break;
      lineStart = lineEnd + 1;
    }
    cursor += text.length;
  }

  async function finish(): Promise<ChapterStreamSummary> {
    await emit(currentTitle || '前言', cursor);
    return {
      chapterCount: emitted,
      totalChars,
      wordCount,
      strategy: headingCount >= 2 ? 'headings' : emitted ? 'sections' : 'chunks'
    };
  }

  return { push, finish };
}
