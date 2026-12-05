import { strFromU8, unzipSync } from 'fflate';
import { chapterize, countWords, type RawChapter } from './chapterize';
import { firstMatch, cleanText, decodeEntities, stripTags } from '../lib/text';

export interface EpubCover {
  bytes: Uint8Array;
  mime: string;
}

export interface EpubParseResult {
  title: string;
  author: string;
  description: string;
  cover: EpubCover | null;
  chapters: RawChapter[];
  totalChars: number;
  wordCount: number;
  strategy: string;
}

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string;
}

const TEXT_EXT = /\.(xhtml|html|htm|xml|opf|ncx)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|svg)$/i;
/** Worker 单 isolate 内存 128MB：原文 buffer + 解压文本/图片必须留足余量。 */
const MAX_UNCOMPRESSED = 64 * 1024 * 1024;

function attr(tag: string, name: string): string {
  return new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] || '';
}

function dirname(path: string): string {
  const index = path.lastIndexOf('/');
  return index >= 0 ? path.slice(0, index) : '';
}

function resolvePath(base: string, href: string): string {
  const cleanHref = href.split('#')[0] || '';
  if (!base) return cleanHref;
  const parts = `${base}/${cleanHref}`.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function findEntry(entries: Record<string, Uint8Array>, path: string): string | null {
  if (entries[path]) return path;
  const lower = path.toLowerCase();
  return Object.keys(entries).find(key => key.toLowerCase() === lower) || null;
}

function htmlToText(html: string): string {
  return decodeEntities(
    stripTags(
      html
        .replace(/<head[\s\S]*?<\/head>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    )
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractHeading(html: string): string {
  const heading = firstMatch(html, /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
  if (heading) return heading.slice(0, 80);
  const title = firstMatch(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
  return title.slice(0, 80);
}

export function parseEpub(bytes: Uint8Array): EpubParseResult {
  let totalUncompressed = 0;
  const entries = unzipSync(bytes, {
    filter: info => {
      if (!TEXT_EXT.test(info.name) && !IMAGE_EXT.test(info.name)) return false;
      totalUncompressed += info.originalSize || 0;
      if (totalUncompressed > MAX_UNCOMPRESSED) {
        throw new Error('EPUB 解压体积超过限制');
      }
      return true;
    }
  });

  const containerPath = findEntry(entries, 'META-INF/container.xml');
  let opfPath = '';
  if (containerPath) {
    const container = strFromU8(entries[containerPath]!);
    opfPath = /full-path\s*=\s*"([^"]+)"/i.exec(container)?.[1] || '';
  }
  if (!opfPath) {
    opfPath = Object.keys(entries).find(key => /\.opf$/i.test(key)) || '';
  }
  if (!opfPath) throw new Error('EPUB 缺少 OPF 文件');

  const opfEntry = findEntry(entries, opfPath);
  if (!opfEntry) throw new Error('EPUB OPF 文件不存在');
  const opf = strFromU8(entries[opfEntry]!);
  const base = dirname(opfEntry);

  const title = cleanText(firstMatch(opf, /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i));
  const author = cleanText(firstMatch(opf, /<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i));
  const description = cleanText(firstMatch(opf, /<dc:description[^>]*>([\s\S]*?)<\/dc:description>/i)).slice(0, 2000);

  const items = new Map<string, ManifestItem>();
  for (const match of opf.matchAll(/<item\b[^>]*>/gi)) {
    const tag = match[0];
    const id = attr(tag, 'id');
    if (!id) continue;
    items.set(id, {
      id,
      href: resolvePath(base, attr(tag, 'href')),
      mediaType: attr(tag, 'media-type'),
      properties: attr(tag, 'properties')
    });
  }

  const spineIds: string[] = [];
  for (const match of opf.matchAll(/<itemref\b[^>]*idref\s*=\s*"([^"]+)"/gi)) {
    if (match[1]) spineIds.push(match[1]);
  }

  const texts: Array<{ title: string; text: string }> = [];
  for (const id of spineIds) {
    const item = items.get(id);
    if (!item || !/xhtml|html|htm/i.test(item.mediaType + item.href)) continue;
    const entryPath = findEntry(entries, item.href);
    if (!entryPath) continue;
    const html = strFromU8(entries[entryPath]!);
    const text = htmlToText(html);
    if (!text) continue;
    texts.push({ title: extractHeading(html), text });
  }

  const totalText = texts.map(entry => entry.text).join('\n\n');
  let chapters: RawChapter[] = [];
  let strategy = 'spine';

  if (texts.length >= 2 && totalText.length / texts.length >= 400) {
    chapters = texts
      .filter(entry => entry.text.length >= 30)
      .map((entry, index) => ({
        index,
        title: entry.title || `第${index + 1}章`,
        content: entry.text,
        chars: entry.text.length,
        start: 0,
        end: 0
      }));
  }

  if (!chapters.length) {
    const chapterized = chapterize(totalText);
    chapters = chapterized.chapters;
    strategy = chapterized.strategy;
  }

  // 封面：properties="cover-image" > meta name="cover" > 文件名含 cover 的图片
  let coverPath = '';
  for (const item of items.values()) {
    if (/cover-image/i.test(item.properties)) coverPath = item.href;
  }
  if (!coverPath) {
    const coverId = /<meta[^>]+name\s*=\s*"cover"[^>]+content\s*=\s*"([^"]+)"/i.exec(opf)?.[1];
    if (coverId && items.get(coverId)) coverPath = items.get(coverId)!.href;
  }
  if (!coverPath) {
    coverPath =
      [...items.values()].find(item => /image\//i.test(item.mediaType) && /cover/i.test(item.href))?.href || '';
  }

  let cover: EpubCover | null = null;
  if (coverPath) {
    const coverEntry = findEntry(entries, coverPath);
    if (coverEntry) {
      const data = entries[coverEntry]!;
      if (data.byteLength <= 6 * 1024 * 1024) {
        const ext = coverEntry.split('.').pop()?.toLowerCase() || 'jpg';
        const mime =
          ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : ext === 'svg' ? 'image/svg+xml' : 'image/jpeg';
        cover = { bytes: data, mime };
      }
    }
  }

  return {
    title,
    author,
    description,
    cover,
    chapters: chapters.slice(0, 5000),
    totalChars: totalText.length,
    wordCount: countWords(totalText),
    strategy
  };
}
