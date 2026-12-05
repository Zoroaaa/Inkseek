import type { Env } from '../../types';
import { getSettings, settingBool, settingNumber } from '../../repositories/settings';
import { absoluteUrl, cleanText, decodeEntities, firstMatch, stripFootnotes, stripTags } from '../../lib/text';
import { renderHtml, type RenderOptions } from '../render';
import { throttleForUrl, withThrottle } from '../../lib/throttle';
import { scoreCandidate, trimDescription, type MetadataQuery, type MetadataResult } from './types';

const ORIGIN = 'https://baike.baidu.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/** 百科词条里正文小节的边界（用于截取「作品简介」） */
const SECTION_STOPS = ['作者简介', '世界观', '作品目录', '角色介绍', '作品荣誉', '衍生作品', '出版信息', '目录'];

interface FetchOutcome {
  html: string | null;
  error: string;
}

async function fetchDirect(env: Env, url: string): Promise<FetchOutcome> {
  try {
    const response = await withThrottle(env, url, throttleForUrl(url), () =>
      fetch(url, {
        redirect: 'follow',
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          Referer: `${ORIGIN}/`
        },
        signal: AbortSignal.timeout(12_000)
      })
    );
    const html = await response.text();
    if (!response.ok) return { html: null, error: `HTTP ${response.status}` };
    if (html.length < 2000) return { html: null, error: `HTTP ${response.status} 内容过短（${html.length} 字节）` };
    return { html, error: '' };
  } catch (error) {
    return { html: null, error: error instanceof Error ? error.message : '网络错误' };
  }
}

async function fetchBaike(env: Env, url: string, useBrowser: boolean, options: RenderOptions): Promise<FetchOutcome> {
  const direct = await fetchDirect(env, url);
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
    if (value) return decodeEntities(value).trim();
  }
  return '';
}

/** 词条属性表：key 去空格（「作 者」→「作者」），value 保留可读空格 */
function parseBasicInfo(html: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const match of html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi)) {
    const key = decodeEntities(stripTags(match[1] || '')).replace(/\s+/g, '');
    const value = decodeEntities(stripTags(match[2] || '')).replace(/\s+/g, ' ').trim();
    if (key && value && !pairs.has(key)) pairs.set(key, value);
  }
  return pairs;
}

/** 从词条正文中截取指定小节（跳过右侧目录里的同名项） */
function extractSection(html: string, heading: string, minLength = 60): string {
  const plain = cleanText(html);
  let from = 0;
  for (;;) {
    const index = plain.indexOf(heading, from);
    if (index < 0) return '';
    const start = index + heading.length;
    let end = plain.length;
    for (const stop of SECTION_STOPS) {
      const stopIndex = plain.indexOf(stop, start + 2);
      if (stopIndex > start && stopIndex < end) end = stopIndex;
    }
    const segment = plain.slice(start, end).trim();
    if (segment.length >= minLength) return segment.slice(0, 1200);
    from = index + heading.length;
  }
}

function splitTags(value: string): string[] {
  return value
    .split(/[·・、/|，,]/)
    .map(item => stripFootnotes(item).replace(/[\[\]【】]/g, '').trim())
    .filter(item => item.length >= 2 && item.length <= 12);
}

export async function searchBaike(env: Env, query: MetadataQuery): Promise<MetadataResult | null> {
  if (!query.title.trim()) return null;
  const settings = await getSettings(env.DB);
  const useBrowser = settingBool(settings, 'metadata_browser_fallback', true);
  const renderOptions: RenderOptions = {
    waitMs: settingNumber(settings, 'metadata_browser_wait_ms', 1000),
    concurrency: settingNumber(settings, 'metadata_browser_concurrency', 8)
  };
  const result = await fetchBaike(env, `${ORIGIN}/item/${encodeURIComponent(query.title)}`, useBrowser, renderOptions);
  if (!result.html) throw new Error(`百度百科失败：${result.error}`);
  const html = result.html;

  const rawTitle =
    metaContent(html, 'og:title') || firstMatch(html, /<title[^>]*>([\s\S]*?)<\/title>/i).replace(/_百度百科$/, '');
  const title = decodeEntities(rawTitle).replace(/_百度百科$/, '').trim();
  if (!title) return null;
  const score = scoreCandidate(query, { title });
  if (score < 0.55) return null;

  const info = parseBasicInfo(html);
  const author = info.get('作者') || info.get('原作') || '';
  const type = info.get('作品类型') || info.get('类型') || info.get('类别') || info.get('题材') || '';
  const statusRaw = info.get('连载状态') || info.get('状态') || '';
  const statusLabel = /完结/.test(statusRaw) ? '完结' : /连载/.test(statusRaw) ? '连载' : '';
  const publisher = info.get('连载平台') || info.get('出版社') || '百度百科';
  const year = /(\d{4})/.exec(info.get('首发时间') || info.get('出版时间') || '')?.[1] || '';
  const cover = metaContent(html, 'og:image') || metaContent(html, 'image');
  let section = extractSection(html, '作品简介');
  const titleIndex = section.indexOf(title);
  if (titleIndex > 0 && titleIndex <= 30) section = section.slice(titleIndex);
  const description =
    trimDescription(section) ||
    trimDescription(metaContent(html, 'og:description') || metaContent(html, 'description') || '') ||
    '';
  const typeTags = splitTags(type);
  const explicitTags = splitTags(info.get('标签') || '');
  const tags = [...new Set([...typeTags, ...explicitTags])].slice(0, 10);

  return {
    provider: 'baike',
    title,
    author,
    description,
    coverUrl: cover ? absoluteUrl(ORIGIN, cover).replace(/^http:\/\//, 'https://') : '',
    publisher,
    year,
    category: [type, statusLabel].filter(Boolean).join(' / '),
    tags,
    rating: null,
    detailUrl: `${ORIGIN}/item/${encodeURIComponent(title)}`,
    confidence: Math.min(
      0.92,
      0.6 + score * 0.2 + (author ? 0.04 : 0) + (type ? 0.04 : 0) + (section.length >= 80 ? 0.04 : 0)
    )
  };
}
