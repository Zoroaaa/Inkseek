import type { Env } from '../../types';
import { getSettings, settingBool, settingNumber } from '../../repositories/settings';
import { stripFootnotes } from '../../lib/text';
import { renderHtml, type RenderOptions } from '../render';
import { throttleForUrl, withThrottle } from '../../lib/throttle';
import { authorSimilarity, titleSimilarity, trimDescription, type MetadataQuery, type MetadataResult } from './types';

/**
 * 百度百科改用移动版（wapbaike）。桌面版对数据中心 IP 经常直接返回安全验证，
 * 移动版在同样网络下可稳定返回完整词条，且页面内嵌 __NEXT_DATA__ 结构化数据。
 */
const ORIGIN = 'https://wapbaike.baidu.com';
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

interface BaikeLemma {
  lemmaId: number;
  lemmaTitle: string;
  lemmaDesc: string;
  isDefault?: number;
  isCurrent?: number;
  rank?: number;
  classify?: string[];
}

interface BaikeCardItem {
  key?: string;
  title?: string;
  data?: Array<{ text?: Array<{ text?: string }> }>;
}

interface BaikeImage {
  url?: string;
  width?: number;
  height?: number;
}

interface BaikePageData {
  lemmaId: number;
  lemmaTitle: string;
  lemmaDesc: string;
  abstract?: Array<{ content?: Array<{ tag?: string; text?: string }> }>;
  abstractAlbum?: { coverPic?: BaikeImage };
  albums?: Array<{ coverPic?: BaikeImage }>;
  card?: { content?: BaikeCardItem[] };
  navigation?: { word?: string; lemmas?: BaikeLemma[] };
  tips?: { isPolyseme?: number };
  extData?: {
    categoryTag?: string;
    classify?: Array<{ path?: string; leafName?: string }>;
    kpdClassify?: Array<{ name?: string }>;
  };
}

interface FetchedPage {
  html: string;
  page: BaikePageData;
}

function parseNextData(html: string): BaikePageData | null {
  const matched = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  if (!matched?.[1]) return null;
  try {
    const data = JSON.parse(matched[1]) as {
      props?: { pageProps?: { pageData?: BaikePageData } };
    };
    return data.props?.pageProps?.pageData || null;
  } catch {
    return null;
  }
}

async function fetchDirect(env: Env, url: string): Promise<string | null> {
  try {
    const response = await withThrottle(env, url, throttleForUrl(url), () =>
      fetch(url, {
        redirect: 'follow',
        headers: {
          'User-Agent': MOBILE_UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          Referer: `${ORIGIN}/`
        },
        signal: AbortSignal.timeout(15_000)
      })
    );
    if (!response.ok) return null;
    const html = await response.text();
    return html.length >= 2000 ? html : null;
  } catch {
    return null;
  }
}

async function fetchPage(
  env: Env,
  url: string,
  useBrowser: boolean,
  options: RenderOptions
): Promise<FetchedPage | null> {
  const direct = await fetchDirect(env, url);
  if (direct) {
    const page = parseNextData(direct);
    if (page) return { html: direct, page };
  }
  if (!useBrowser || !env.BROWSER) return null;
  try {
    const rendered = await renderHtml(env, url, options);
    const page = parseNextData(rendered);
    return page ? { html: rendered, page } : null;
  } catch {
    return null;
  }
}

function cardValue(page: BaikePageData, titles: string[]): string {
  for (const title of titles) {
    const item = page.card?.content?.find(entry => entry.title === title || entry.key === title);
    if (!item) continue;
    const text = (item.data || [])
      .flatMap(entry => (entry.text || []).map(text => text.text || ''))
      .join('、')
      .trim();
    if (text) return cleanValue(text);
  }
  return '';
}

/** 去掉字段首尾的多余分隔符与空白，例如「已完结、」「、重庆出版社」。 */
function cleanValue(value: string): string {
  return value
    .replace(/^[\s、，,·・/|]+/, '')
    .replace(/[\s、，,·・/|]+$/, '')
    .trim();
}

function classifyLabels(page: BaikePageData): string[] {
  return [
    ...(page.extData?.kpdClassify || []).map(item => item.name || ''),
    ...(page.extData?.classify || []).flatMap(item => [item.leafName || '', item.path || ''])
  ].filter(Boolean);
}

function isBookLike(text: string): boolean {
  if (/电影|电视剧|歌曲|动漫|动画|漫画|游戏|话剧|综艺|纪录片|诗歌|专辑|词语|人物|公司|品牌|软件|节目|广播剧|舞台剧/.test(text)) {
    return false;
  }
  return /小说|文学|图书|书刊|读物|轻小说/.test(text);
}

function toLemma(page: BaikePageData): BaikeLemma {
  return {
    lemmaId: page.lemmaId,
    lemmaTitle: page.lemmaTitle,
    lemmaDesc: page.lemmaDesc,
    isCurrent: 1,
    classify: classifyLabels(page)
  };
}

function scoreLemma(query: MetadataQuery, lemma: BaikeLemma): number {
  const titleScore = titleSimilarity(query.title, lemma.lemmaTitle);
  if (titleScore < 0.5) return -1;
  const labels = (lemma.classify || []).join(' ');
  if (!isBookLike(`${lemma.lemmaDesc} ${labels}`)) return -1;

  let score = 0.4 + titleScore * 0.3;
  if ((lemma.classify || []).some(item => /小说|文学|书刊/.test(item))) score += 0.1;
  if (lemma.isCurrent) score += 0.05;
  if (query.author) {
    const desc = `${lemma.lemmaDesc} ${labels}`;
    score += authorSimilarity(query.author, desc) > 0 || desc.includes(query.author) ? 0.45 : -0.35;
  }
  score -= Math.min(0.1, (lemma.rank || 1) * 0.01);
  return score;
}

function pickCandidate(query: MetadataQuery, page: BaikePageData): { lemma: BaikeLemma; needFetch: boolean } | null {
  const isPolyseme = Boolean(page.tips?.isPolyseme) || Boolean(page.navigation?.lemmas?.length);
  const lemmas = isPolyseme ? [toLemma(page), ...(page.navigation?.lemmas || [])] : [toLemma(page)];
  let best: BaikeLemma | null = null;
  let bestScore = 0;
  for (const lemma of lemmas) {
    const score = scoreLemma(query, lemma);
    if (score > bestScore) {
      bestScore = score;
      best = lemma;
    }
  }
  if (!best) return null;
  return { lemma: best, needFetch: best.lemmaId !== page.lemmaId };
}

interface DateParts {
  year: number;
  month: number;
  day: number;
  index: number;
}

/** 支持完整日期、年月与年份；缺失的月日按 1 处理。 */
function extractDates(value: string): DateParts[] {
  const parts: DateParts[] = [];
  const spans: Array<[number, number]> = [];
  const full = /(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})\s*日?/g;
  for (const matched of value.matchAll(full)) {
    const year = Number(matched[1]);
    const month = Number(matched[2]);
    const day = Number(matched[3]);
    if (year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      parts.push({ year, month, day, index: matched.index ?? 0 });
      spans.push([matched.index ?? 0, (matched.index ?? 0) + matched[0].length]);
    }
  }
  const loose = /(\d{4})\s*(?:年\s*(\d{1,2})\s*月?|[年\-/.])/g;
  for (const matched of value.matchAll(loose)) {
    const index = matched.index ?? 0;
    if (spans.some(([start, end]) => index >= start && index < end)) continue;
    const year = Number(matched[1]);
    const month = Number(matched[2] || 1);
    if (year >= 1900 && month >= 1 && month <= 12) parts.push({ year, month, day: 1, index });
  }
  return parts.sort((a, b) => a.index - b.index);
}

function toTimestamp(parts: DateParts | undefined): number | null {
  return parts ? Date.UTC(parts.year, parts.month - 1, parts.day) : null;
}

function parseDate(value: string): number | null {
  return toTimestamp(extractDates(value)[0]);
}

function parseLastDate(value: string): number | null {
  const dates = extractDates(value);
  return toTimestamp(dates[dates.length - 1]);
}

function splitTags(value: string): string[] {
  return value
    .split(/[·・、/|，,]/)
    .map(item => stripFootnotes(item).replace(/[\[\]【】]/g, '').trim())
    .filter(item => item.length >= 2 && item.length <= 20);
}

/** 百科分类里常见的泛化标签，作为标签展示没有区分度。 */
const GENERIC_TAGS = new Set([
  '小说作品',
  '文学作品',
  '书籍',
  '小说',
  '人文学科',
  '文学',
  '诗文',
  '中国',
  '已完结',
  '连载中'
]);

/** 分类信息缺失时，从简介文本里兜底提取题材词。 */
const GENRE_WORDS = [
  '东方玄幻',
  '异世大陆',
  '幻想修仙',
  '玄幻',
  '奇幻',
  '武侠',
  '仙侠',
  '都市',
  '言情',
  '青春',
  '现实',
  '军事',
  '历史',
  '游戏',
  '体育',
  '科幻',
  '悬疑',
  '灵异',
  '恐怖',
  '推理',
  '探案',
  '无限流',
  '诸天',
  '位面',
  '洪荒',
  '末世',
  '丧尸',
  '盗墓',
  '穿越',
  '重生',
  '系统',
  '轻小说',
  '同人',
  '群像',
  '求生',
  '脑洞',
  '克苏鲁',
  '蒸汽朋克',
  '修真',
  '剑修',
  '竞技',
  '电竞',
  '校园',
  '职场',
  '种田',
  '争霸',
  '无敌流',
  '西游',
  '三国',
  '神话'
];

function buildTags(page: BaikePageData, type: string, content: string): string[] {
  const raw = splitTags(page.extData?.categoryTag || '')
    .concat(splitTags(type))
    .concat(classifyLabels(page).flatMap(label => splitTags(label)));
  const genre = GENRE_WORDS.filter(word => `${type} ${content}`.includes(word));
  return [...new Set(raw.concat(genre))]
    .map(cleanValue)
    .filter(tag => tag.length >= 2 && tag.length <= 20 && !GENERIC_TAGS.has(tag))
    .slice(0, 10);
}

function abstractText(page: BaikePageData): string {
  const text = (page.abstract || [])
    .flatMap(section => (section.content || []).filter(item => item.tag === 'text').map(item => item.text || ''))
    .join('')
    .trim();
  return stripFootnotes(text).replace(/\s+/g, ' ').trim();
}

/**
 * 移动版 og:image 固定是站点 logo，不能用；真实书籍封面在相册的 coverPic 里。
 * 只接受竖版图片，避免把横幅、作者照片或站点图当成封面。
 */
function extractCoverUrl(page: BaikePageData): string {
  const pictures = [page.abstractAlbum?.coverPic, ...(page.albums || []).map(album => album.coverPic)];
  for (const picture of pictures) {
    const raw = (picture?.url || '').trim();
    const url = raw.startsWith('//') ? `https:${raw}` : raw;
    if (!url || !/^https?:\/\//.test(url) || /cms\/static\/baike\.png/i.test(url)) continue;
    const width = Number(picture?.width || 0);
    const height = Number(picture?.height || 0);
    if (width > 0 && height > 0 && height < width * 1.1) continue;
    return url;
  }
  return '';
}

export async function searchBaike(env: Env, query: MetadataQuery): Promise<MetadataResult | null> {
  if (!query.title.trim()) return null;
  const settings = await getSettings(env.DB);
  const useBrowser = settingBool(settings, 'metadata_browser_fallback', true);
  const renderOptions: RenderOptions = {
    waitMs: settingNumber(settings, 'metadata_browser_wait_ms', 1000),
    concurrency: settingNumber(settings, 'metadata_browser_concurrency', 8)
  };

  const entryUrl = `${ORIGIN}/item/${encodeURIComponent(query.title)}`;
  const entry = await fetchPage(env, entryUrl, useBrowser, renderOptions);
  if (!entry) return null;

  const picked = pickCandidate(query, entry.page);
  if (!picked) return null;

  let final = entry;
  if (picked.needFetch) {
    const word = entry.page.navigation?.word || query.title;
    const subUrl = `${ORIGIN}/item/${encodeURIComponent(word)}/${picked.lemma.lemmaId}`;
    const sub = await fetchPage(env, subUrl, useBrowser, renderOptions);
    if (!sub) return null;
    final = sub;
  }

  const page = final.page;
  const title = page.lemmaTitle.trim();
  const titleScore = titleSimilarity(query.title, title);
  if (!title || titleScore < 0.5) return null;
  if (!isBookLike(`${page.lemmaDesc} ${classifyLabels(page).join(' ')}`)) return null;

  const author = cardValue(page, ['作者', '原作', '原作者']);
  const abstract = abstractText(page);
  const authorScore = query.author && author ? authorSimilarity(query.author, author) : 0;
  const protagonist = (query.protagonist || '').trim();
  const roles = cardValue(page, ['主要角色', '主要人物', '主角']);
  // 主角名旁证：书名必须完全一致，且词条、摘要或「主要角色」字段提到主角
  const protagonistMatch =
    Boolean(protagonist) &&
    titleScore >= 1 &&
    (page.lemmaDesc.includes(protagonist) || abstract.includes(protagonist) || roles.includes(protagonist));
  if (query.author) {
    if (author) {
      // 百科给出作者时必须一致；仅书名相同不能证明是同一本书
      if (authorScore < 0.5) throw new Error('author_mismatch');
    } else {
      // 百科没给作者时，必须书名完全一致且词条/摘要明确提到作者，或用主角名旁证
      const mentioned = page.lemmaDesc.includes(query.author) || abstract.includes(query.author);
      if (!(titleScore >= 1 && mentioned) && !protagonistMatch) throw new Error('author_unverified');
    }
  } else if (!protagonistMatch) {
    // 既没有可信作者也没有主角旁证：无法确认词条归属，宁可不用百科也不写入可能错误的内容
    throw new Error('author_unverified');
  }

  const type = cardValue(page, ['作品类型', '类型', '类别', '题材', '文学体裁']);
  const statusRaw = cardValue(page, ['连载状态', '状态']);
  const serialLabel = /完结/.test(statusRaw) ? '完结' : /连载/.test(statusRaw) ? '连载' : '';
  const publisher = cardValue(page, ['连载平台', '出版社']);
  const firstRaw = cardValue(page, ['首发时间', '首版时间', '首次出版', '出版时间', '连载时间', '创作年代']);
  const firstPublishedAt = parseDate(firstRaw);
  const explicitEnd = parseDate(cardValue(page, ['完结时间']));
  const rangeEnd = parseLastDate(firstRaw);
  const completedAt = explicitEnd || (rangeEnd && rangeEnd !== firstPublishedAt ? rangeEnd : null);

  const description = trimDescription(abstract) || trimDescription(page.lemmaDesc) || '';

  const tags = buildTags(page, type, page.lemmaDesc);

  const confidence = Math.min(
    0.96,
    Math.max(
      0.5,
      0.68 +
        titleScore * 0.15 +
        (authorScore >= 0.8 ? 0.1 : authorScore >= 0.5 ? 0.05 : 0) +
        (description.length >= 80 ? 0.03 : 0)
    )
  );

  return {
    provider: 'baike',
    title,
    author,
    description,
    coverUrl: extractCoverUrl(page),
    publisher: publisher || '百度百科',
    year: firstPublishedAt ? String(new Date(firstPublishedAt).getUTCFullYear()) : '',
    category: [type, serialLabel].filter(Boolean).join(' / '),
    tags,
    rating: null,
    detailUrl: `${ORIGIN}/item/${encodeURIComponent(title)}/${page.lemmaId}`,
    firstPublishedAt,
    completedAt,
    confidence
  };
}
