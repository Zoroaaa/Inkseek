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

export function countWords(text: string): number {
  const cjk = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length || 0;
  const latin = text.match(/[A-Za-z0-9]+/g)?.length || 0;
  return cjk + latin;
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

function fallbackSections(text: string): RawChapter[] {
  const chapters: RawChapter[] = [];
  const paragraphs = text.split(/\n\s*\n/);
  let buffer = '';
  let bufferStart = 0;
  let cursor = 0;
  for (const paragraph of paragraphs) {
    if (!buffer) bufferStart = cursor;
    buffer += paragraph + '\n\n';
    cursor += paragraph.length + 2;
    if (buffer.length >= FALLBACK_CHUNK_CHARS) {
      pushChapter(chapters, `第${chapters.length + 1}节`, buffer, bufferStart, cursor);
      buffer = '';
    }
  }
  if (buffer.trim()) pushChapter(chapters, `第${chapters.length + 1}节`, buffer, bufferStart, cursor);
  return chapters;
}

/**
 * 章节切分：识别常见“第X章/回/卷/节”标题；识别不到时按 5000 字切节。
 * 不追求完美目录，保证阅读器始终有可翻页的稳定结构。
 */
export function chapterize(rawText: string): ChapterizeResult {
  const text = rawText.replace(/\r\n?/g, '\n').replace(/\u3000/g, ' ').trim();
  if (!text) return { chapters: [], totalChars: 0, wordCount: 0, strategy: 'chunks' };

  const lines = text.split('\n');
  const chapters: RawChapter[] = [];
  let currentTitle = '';
  let currentStart = 0;
  let bufferStart = 0;
  let buffer: string[] = [];
  let cursor = 0;
  let headingCount = 0;

  const flush = (end: number) => {
    if (!buffer.length) return;
    const content = buffer.join('\n');
    pushChapter(chapters, currentTitle || '前言', content, currentStart, end);
    buffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const lineStart = cursor;
    cursor += line.length + 1;
    const trimmed = line.trim();
    const headingMatch = trimmed.length <= 60 ? HEADING_RE.exec(trimmed) : null;

    if (headingMatch?.[1]) {
      if (headingCount === 0 && buffer.join('').trim()) {
        // 第一章之前的版权/简介：内容较多才单独成章
        if (buffer.join('').trim().length >= 300) {
          flush(lineStart);
          currentTitle = '前言';
          currentStart = lineStart;
          buffer = [];
          bufferStart = lineStart;
        }
      }
      if (headingCount > 0) flush(lineStart);
      headingCount += 1;
      currentTitle = headingMatch[1].trim();
      currentStart = lineStart;
      bufferStart = lineStart;
      buffer = [];
      continue;
    }

    if (!buffer.length) bufferStart = lineStart;
    buffer.push(line);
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

  const limited = chapters.slice(0, MAX_CHAPTERS);
  return {
    chapters: limited,
    totalChars: text.length,
    wordCount: countWords(text),
    strategy: 'headings'
  };
}
