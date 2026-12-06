import type { Env } from '../types';
import { COVER_THROTTLE, withThrottle } from '../lib/throttle';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash;
}

const PALETTES = [
  { paper: '#f3ead7', ink: '#15233f', accent: '#d94f2b', muted: '#7b6a52' },
  { paper: '#eef1e6', ink: '#173b36', accent: '#c65b2e', muted: '#5f7469' },
  { paper: '#f7efe2', ink: '#2a2350', accent: '#c53d2f', muted: '#786b55' },
  { paper: '#eaeef3', ink: '#12283f', accent: '#b5452f', muted: '#5d6c7c' },
  { paper: '#f6e8dd', ink: '#382417', accent: '#9c3d25', muted: '#806653' }
];

function wrapTitle(title: string, perLine: number, maxLines: number): string[] {
  const chars = [...title.replace(/\s+/g, '')];
  const lines: string[] = [];
  for (let i = 0; i < chars.length && lines.length < maxLines; i += perLine) {
    lines.push(chars.slice(i, i + perLine).join(''));
  }
  if (chars.length > perLine * maxLines) {
    const last = lines[maxLines - 1] || '';
    lines[maxLines - 1] = `${last.slice(0, Math.max(0, perLine - 1))}…`;
  }
  return lines;
}

/** 确定性生成封面：同一本书永远得到同一套配色与版式。 */
export function generateSvgCover(title: string, author: string): string {
  const palette = PALETTES[hashString(`${title}|${author}`) % PALETTES.length]!;
  const lines = wrapTitle(title || '未命名', 7, 5);
  const fontSize = lines.length >= 5 ? 64 : lines.length === 4 ? 70 : 78;
  const startY = 240;
  const lineHeight = fontSize + 18;
  const titleSpans = lines
    .map(
      (line, index) =>
        `<tspan x="64" y="${startY + index * lineHeight}">${escapeXml(line)}</tspan>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900" role="img" aria-label="${escapeXml(
    title
  )}">
  <rect width="600" height="900" fill="${palette.paper}"/>
  <circle cx="520" cy="92" r="150" fill="${palette.accent}" opacity="0.12"/>
  <circle cx="560" cy="760" r="210" fill="${palette.ink}" opacity="0.06"/>
  <path d="M64 120 H536" stroke="${palette.ink}" stroke-width="2" opacity="0.18"/>
  <path d="M64 150 H180" stroke="${palette.accent}" stroke-width="8"/>
  <text x="64" y="96" font-family="'Songti SC','Noto Serif CJK SC','SimSun',serif" font-size="20" letter-spacing="6" fill="${palette.muted}">墨 寻 · INKSEEK</text>
  <text font-family="'Songti SC','Noto Serif CJK SC','SimSun',serif" font-size="${fontSize}" font-weight="700" fill="${palette.ink}">${titleSpans}</text>
  <path d="M64 ${startY + lines.length * lineHeight + 12} H120" stroke="${palette.accent}" stroke-width="4"/>
  <text x="64" y="${startY + lines.length * lineHeight + 66}" font-family="'Songti SC','Noto Serif CJK SC','SimSun',serif" font-size="28" fill="${palette.muted}">${escapeXml(
    author || '佚名'
  )}</text>
  <text x="536" y="824" text-anchor="end" font-family="'Songti SC','Noto Serif CJK SC','SimSun',serif" font-size="18" letter-spacing="4" fill="${palette.muted}">墨寻藏书</text>
  <path d="M64 852 H536" stroke="${palette.ink}" stroke-width="1" opacity="0.16"/>
</svg>`;
}

/** 只接受位图封面。SVG 可以在同源页面执行脚本，任何来源的 SVG 都不允许进公开桶。 */
const ALLOWED_COVER_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function extFromMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  return 'jpg';
}

function normalizeMime(raw: string): string {
  const value = raw.split(';')[0]?.trim().toLowerCase() || '';
  if (value === 'image/jpg' || value === 'image/pjpeg') return 'image/jpeg';
  return value;
}

export function isAllowedCoverMime(raw: string): boolean {
  return ALLOWED_COVER_MIME.has(normalizeMime(raw));
}

/** 内容哈希作为文件名，同一张图重复抓取会覆盖同一对象、不会产生重复候选 */
async function coverContentHash(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function uploadCoverBytes(
  env: Env,
  bookId: string,
  bytes: Uint8Array,
  mime: string,
  source: string
): Promise<string | null> {
  const normalized = normalizeMime(mime);
  if (!ALLOWED_COVER_MIME.has(normalized)) return null;
  if (bytes.byteLength > 6 * 1024 * 1024) return null;
  // 只按内容哈希命名：不同来源的同一张图会落到同一个 key，避免重复候选
  const key = `covers/${bookId}/${await coverContentHash(bytes)}.${extFromMime(normalized)}`;
  await env.MEDIA_PUBLIC.put(key, bytes, {
    httpMetadata: {
      contentType: normalized,
      cacheControl: 'public, max-age=31536000, immutable'
    }
  });
  return key;
}

async function fetchCoverBytes(
  env: Env,
  url: string,
  source: string
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const referer =
    source === 'qidian'
      ? 'https://book.qidian.com/'
      : source === 'baike'
        ? 'https://baike.baidu.com/'
        : undefined;
  try {
    const response = await withThrottle(env, url, COVER_THROTTLE, () =>
      fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          ...(referer ? { Referer: referer } : {})
        },
        signal: AbortSignal.timeout(15_000),
        redirect: 'follow'
      })
    );
    if (!response.ok) return null;
    const mime = normalizeMime(response.headers.get('content-type') || '');
    if (!ALLOWED_COVER_MIME.has(mime)) return null;
    const length = Number(response.headers.get('content-length') || '0');
    if (length > 6 * 1024 * 1024) return null;
    return { bytes: new Uint8Array(await response.arrayBuffer()), mime };
  } catch {
    return null;
  }
}

export async function downloadCoverToR2(
  env: Env,
  bookId: string,
  rawUrl: string,
  source: string
): Promise<string | null> {
  let url = rawUrl.trim();
  if (!url) return null;
  if (url.startsWith('//')) url = `https:${url}`;
  if (url.startsWith('http://')) url = url.replace(/^http:/, 'https:');
  // 起点 600px 封面偶尔不可用，回退到原始 180px，避免整张封面丢失
  const variants = [url];
  if (/\/600$/.test(url)) variants.push(url.replace(/\/600$/, '/180'));

  for (const candidate of variants) {
    const fetched = await fetchCoverBytes(env, candidate, source);
    if (fetched) return uploadCoverBytes(env, bookId, fetched.bytes, fetched.mime, source);
  }
  return null;
}

export async function uploadGeneratedCover(
  env: Env,
  bookId: string,
  title: string,
  author: string
): Promise<string> {
  const svg = generateSvgCover(title, author);
  const key = `covers/${bookId}/generated.svg`;
  await env.MEDIA_PUBLIC.put(key, svg, {
    httpMetadata: {
      contentType: 'image/svg+xml; charset=utf-8',
      cacheControl: 'public, max-age=31536000, immutable'
    }
  });
  return key;
}
