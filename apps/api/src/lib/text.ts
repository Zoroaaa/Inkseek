const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function stripTags(input: string): string {
  return input.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ');
}

const FOOTNOTE_RE = /\[\s*(?:\d{1,3}|注\s*\d{1,3}|citation needed)\s*\]/gi;

/** 去掉百科/维基的脚注引用，如 [1]、[11]、[注 1] */
export function stripFootnotes(input: string): string {
  return input.replace(FOOTNOTE_RE, '').replace(/[ \t]{2,}/g, ' ').trim();
}

export function cleanText(input: string): string {
  return stripFootnotes(decodeEntities(stripTags(input))).replace(/\s+/g, ' ').trim();
}

export function firstMatch(html: string, re: RegExp): string {
  const match = html.match(re);
  if (!match?.[1]) return '';
  return cleanText(match[1]);
}

export function absoluteUrl(base: string, href: string): string {
  if (!href) return '';
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

export interface FetchTextResult {
  ok: boolean;
  status: number;
  text: string;
  url: string;
}

/** 带超时与一次重试的文本抓取；失败返回 ok=false，由 provider 决定降级。 */
export async function fetchText(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000,
  retries = 1
): Promise<FetchTextResult> {
  let lastStatus = 0;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          ...(init.headers as Record<string, string> | undefined)
        },
        signal: AbortSignal.timeout(timeoutMs)
      });
      lastStatus = response.status;
      if (!response.ok) continue;
      return { ok: true, status: response.status, text: await response.text(), url: response.url || url };
    } catch {
      // 网络错误 / 超时：下一次重试
    }
  }
  return { ok: false, status: lastStatus, text: '', url };
}

export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000
): Promise<T | null> {
  try {
    const response = await fetch(url, {
      ...init,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        ...(init.headers as Record<string, string> | undefined)
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** 提取正文首屏用于 AI 识别与简介兜底，避免把整本书塞进提示词。tailChars 为 0 时只取开头。 */
export function sampleText(text: string, headChars = 8000, tailChars = 1500): string {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (tailChars <= 0) return normalized.slice(0, headChars);
  if (normalized.length <= headChars + tailChars) return normalized;
  return `${normalized.slice(0, headChars)}\n……\n${normalized.slice(-tailChars)}`;
}
