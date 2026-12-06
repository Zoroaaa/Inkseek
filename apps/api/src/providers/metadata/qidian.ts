import type { Env } from '../../types';
import { getSettings, settingBool, settingNumber } from '../../repositories/settings';
import { absoluteUrl, decodeEntities, firstMatch, stripTags } from '../../lib/text';
import { renderHtml, type RenderOptions } from '../render';
import { throttleForUrl, withThrottle } from '../../lib/throttle';
import { scoreCandidate, titleSimilarity, trimDescription, type MetadataQuery, type MetadataResult } from './types';

const MOBILE_ORIGIN = 'https://m.qidian.com';
const DESKTOP_ORIGIN = 'https://www.qidian.com';
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/** 起点标签区/分类区里混入的作品属性词，不作为题材/风格标签使用 */
const TAG_BLACKLIST = new Set([
  '签约',
  'VIP',
  'vip',
  '完本',
  '连载',
  '免费',
  '上架',
  '精品',
  '首发',
  '独家',
  '征文',
  '相似标签小说'
]);

const CHANNEL_PATH = /qidian\.com\/(category\/catid|kehuan|xuanhuan|xianxia|dushi|lishi|wuxia|youxi|xuanyi|yanqing|2cy)/i;

interface FetchOutcome {
  html: string | null;
  error: string;
}

async function fetchDirect(env: Env, url: string, ua: string, referer: string): Promise<FetchOutcome> {
  try {
    const response = await withThrottle(env, url, throttleForUrl(url), () =>
      fetch(url, {
        headers: {
          'User-Agent': ua,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          Referer: referer
        },
        signal: AbortSignal.timeout(12_000)
      })
    );
    const html = await response.text();
    if (!response.ok) return { html: null, error: `HTTP ${response.status}` };
    if (html.length < 1500) return { html: null, error: `HTTP ${response.status} 内容过短（${html.length} 字节，疑似反爬挑战）` };
    return { html, error: '' };
  } catch (error) {
    return { html: null, error: error instanceof Error ? error.message : '网络错误' };
  }
}

/** 直连失败时用 Browser Rendering 执行 JS 探针；未开启或未绑定时返回直连错误。 */
async function fetchPage(
  env: Env,
  url: string,
  ua: string,
  referer: string,
  useBrowser: boolean,
  options: RenderOptions
): Promise<FetchOutcome> {
  const direct = await fetchDirect(env, url, ua, referer);
  if (direct.html) return direct;
  if (!useBrowser || !env.BROWSER) return direct;
  try {
    return { html: await renderHtml(env, url, options), error: '' };
  } catch (error) {
    const rendered = error instanceof Error ? error.message : '渲染失败';
    return { html: null, error: `${direct.error}；浏览器渲染失败：${rendered}` };
  }
}

function metaContent(html: string, property: string): string {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i')
  ];
  for (const pattern of patterns) {
    const value = firstMatch(html, pattern);
    if (value) return value;
  }
  return '';
}

function anchorText(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)]
    .map(match => decodeEntities(stripTags(match[1] || '')).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

interface Candidate {
  id: string;
  title: string;
  score: number;
}

function extractAnchorTitle(inner: string): string {
  const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(inner)?.[1];
  const mark = /<mark[^>]*>([\s\S]*?)<\/mark>/i.exec(inner)?.[1];
  return decodeEntities(stripTags(heading || mark || inner)).replace(/\s+/g, ' ').trim();
}

function searchCandidates(html: string, query: MetadataQuery): Candidate[] {
  const patterns = [
    /<a[^>]+href="(?:https?:)?\/\/m\.qidian\.com\/(?:chapter|book)\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
    /<a[^>]+href="(?:https?:)?\/\/(?:www\.)?qidian\.com\/book\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
    /<a[^>]+href="(?:https?:)?\/\/book\.qidian\.com\/info\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi
  ];
  const byId = new Map<string, Candidate>();
  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      const id = match[1] || '';
      const title = extractAnchorTitle(match[2] || '');
      if (!id || !title || title.length > 60) continue;
      const score = titleSimilarity(query.title, title);
      const existing = byId.get(id);
      if (!existing || score > existing.score) byId.set(id, { id, title, score });
    }
  }
  return [...byId.values()].filter(row => row.score >= 0.5).sort((a, b) => b.score - a.score);
}

async function findBookId(
  env: Env,
  query: MetadataQuery,
  useBrowser: boolean,
  options: RenderOptions
): Promise<{ id: string | null; error: string }> {
  let pageWorked = false;
  // 手机版搜索页没有桌面版的 JS 挑战，优先直连
  const mobile = await fetchPage(
    env,
    `${MOBILE_ORIGIN}/search?kw=${encodeURIComponent(query.title)}`,
    MOBILE_UA,
    `${MOBILE_ORIGIN}/`,
    useBrowser,
    options
  );
  if (mobile.html) {
    pageWorked = true;
    const candidates = searchCandidates(mobile.html, query);
    if (candidates[0]) return { id: candidates[0].id, error: '' };
  }

  const desktop = await fetchPage(
    env,
    `${DESKTOP_ORIGIN}/so/${encodeURIComponent(query.title)}.html`,
    DESKTOP_UA,
    `${DESKTOP_ORIGIN}/`,
    useBrowser,
    options
  );
  if (desktop.html) {
    pageWorked = true;
    const candidates = searchCandidates(desktop.html, query);
    if (candidates[0]) return { id: candidates[0].id, error: '' };
  }

  // 搜索页都被拦截时，用 Bing 索引兜底找书籍 ID
  const bing = await fetchDirect(
    env,
    `https://www.bing.com/search?q=site%3Aqidian.com%2Fbook+${encodeURIComponent(query.title)}`,
    DESKTOP_UA,
    'https://www.bing.com/'
  );
  if (bing.html) {
    const id = /qidian\.com\/book\/(\d+)/i.exec(bing.html)?.[1];
    if (id) return { id, error: '' };
  }
  return {
    id: null,
    error: pageWorked ? '' : `起点搜索失败：手机版 ${mobile.error}；桌面版 ${desktop.error}`
  };
}

function uniqueTags(values: string[]): string[] {
  return [...new Set(values)]
    .filter(tag => tag.length >= 2 && tag.length <= 8 && !TAG_BLACKLIST.has(tag))
    .slice(0, 10);
}

function parseTags(html: string): string[] {
  const tags = new Set<string>();
  const direct = metaContent(html, 'og:novel:tag') || metaContent(html, 'og:novel:tags');
  if (direct) {
    for (const item of direct.split(/[,，、/|]/)) {
      const value = item.trim();
      if (value) tags.add(value);
    }
  }
  // 手机版：https://m.qidian.com/category/tags/xxx/
  for (const value of anchorText(html, /<a[^>]+href="[^"]*m\.qidian\.com\/category\/tags\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
    tags.add(value);
  }
  // 桌面版：https://www.qidian.com/all/tag%E8%BD%BB%E6%9D%BE/
  for (const value of anchorText(html, /<a[^>]+href="[^"]*qidian\.com\/all\/tag[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
    tags.add(value);
  }
  // 二级分类（如「时空穿梭」「轻小说」）也是可信题材标签
  for (const value of anchorText(html, /<a[^>]+href="[^"]*qidian\.com\/all\/chanId[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
    tags.add(value);
  }
  return uniqueTags([...tags]);
}

function parseChannels(html: string): string[] {
  const values = new Set<string>();
  for (const match of html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = match[1] || '';
    if (!CHANNEL_PATH.test(href)) continue;
    const text = decodeEntities(stripTags(match[2] || ''))
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/频道$/, '');
    if (text) values.add(text);
  }
  return [...values];
}

function upgradeCover(url: string): string {
  const clean = url.split('?')[0] || url;
  // 起点封面默认是 180px，换成 600px 更清晰；不是标准封面地址时保持原样
  return clean.replace(/(bookcover\.yuewen\.com\/qdbimg\/\d+\/\d+)\/\d+$/i, '$1/600');
}

export async function searchQidian(env: Env, query: MetadataQuery): Promise<MetadataResult | null> {
  if (!query.title.trim()) return null;
  const settings = await getSettings(env.DB);
  const useBrowser = settingBool(settings, 'metadata_browser_fallback', true);
  const renderOptions: RenderOptions = {
    waitMs: settingNumber(settings, 'metadata_browser_wait_ms', 1000),
    concurrency: settingNumber(settings, 'metadata_browser_concurrency', 8)
  };

  const found = await findBookId(env, query, useBrowser, renderOptions);
  if (!found.id) {
    if (found.error) throw new Error(found.error);
    return null;
  }

  const detailUrl = `${MOBILE_ORIGIN}/book/${found.id}/`;
  let detail = await fetchPage(env, detailUrl, MOBILE_UA, `${MOBILE_ORIGIN}/`, useBrowser, renderOptions);
  if (!detail.html) {
    const desktopUrl = `${DESKTOP_ORIGIN}/book/${found.id}/`;
    detail = await fetchPage(env, desktopUrl, DESKTOP_UA, `${DESKTOP_ORIGIN}/`, useBrowser, renderOptions);
  }
  if (!detail.html) throw new Error(`起点详情页失败：${detail.error}`);
  const html = detail.html;

  const title =
    metaContent(html, 'og:novel:book_name') ||
    metaContent(html, 'og:title') ||
    firstMatch(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const author =
    metaContent(html, 'og:novel:author') ||
    anchorText(html, /<a[^>]+href="[^"]*qidian\.com\/author\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)[0] ||
    firstMatch(html, /作者[:：]\s*([^<\s]{1,30}?)(?=更新时间|最后更新|<|\s)/i);
  if (!title) return null;

  const score = scoreCandidate(query, { title, author });
  if (score < 0.5) return null;

  const status =
    metaContent(html, 'og:novel:status') || (html.includes('完本') ? '完本' : html.includes('连载') ? '连载' : '');
  const statusLabel = /完本|完结/.test(status) ? '完结' : /连载/.test(status) ? '连载' : '';
  const channels = parseChannels(html);
  const category =
    [...new Set(channels)].slice(0, 2).join(' / ') || metaContent(html, 'og:novel:category');
  const cover =
    metaContent(html, 'og:image') ||
    firstMatch(html, /"(?:image|cover)"\s*:\s*"(https?:\\?\/\\?\/[^"]*bookcover[^"]+)"/i)?.replace(/\\\//g, '/') ||
    firstMatch(html, /(https?:\/\/bookcover\.yuewen\.com\/qdbimg\/\d+\/\d+\/\d+)/i) ||
    firstMatch(html, /<img[^>]+(?:data-src|src)="([^"]*bookcover[^"]*)"/i) ||
    firstMatch(html, /(https?:\/\/[^"']*doubaocdn\.com\/s\/[^"']+)/i) ||
    firstMatch(html, /<div[^>]+class="[^"]*(?:book-img|book-cover)[^"]*"[\s\S]{0,300}?<img[^>]+src="([^"]+)"/i);
  const description =
    trimDescription(metaContent(html, 'og:description') || metaContent(html, 'description') || '') ||
    trimDescription(firstMatch(html, /<div[^>]+class="[^"]*(?:book-intro|intro)[^"]*"[^>]*>([\s\S]*?)<\/div>/i)) ||
    '';

  return {
    provider: 'qidian',
    title,
    author,
    description,
    coverUrl: cover ? upgradeCover(absoluteUrl(MOBILE_ORIGIN, cover).replace(/^http:\/\//, 'https://')) : '',
    publisher: '起点中文网',
    year: /(\d{4})/.exec(metaContent(html, 'og:novel:update_time') || '')?.[1] || '',
    category: [category, statusLabel].filter(Boolean).join(' / '),
    tags: parseTags(html),
    rating: null,
    detailUrl,
    firstPublishedAt: null,
    completedAt: null,
    confidence: Math.min(0.95, 0.75 + score * 0.2)
  };
}
