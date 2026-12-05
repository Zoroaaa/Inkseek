import type { Env } from '../../types';
import { getSettings, settingBool, settingNumber } from '../../repositories/settings';
import { fetchText, firstMatch, cleanText } from '../../lib/text';
import { renderHtml, renderText, type RenderOptions } from '../render';
import { throttleForUrl, withThrottle } from '../../lib/throttle';
import { scoreCandidate, trimDescription, type MetadataQuery, type MetadataResult } from './types';

interface DoubanSuggestion {
  title?: string;
  author_name?: string;
  url?: string;
  pic?: string;
  id?: string;
  year?: string;
}

function normalizeCover(url: string): string {
  return url.replace(/^http:\/\//, 'https://').replace(/\/s\//, '/l/');
}

function randomBid(): string {
  return Math.random().toString(36).slice(2, 12);
}

function parseSuggestJson(raw: string): DoubanSuggestion[] | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) ? (value as DoubanSuggestion[]) : null;
  } catch {
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start < 0 || end <= start) return null;
    try {
      const value = JSON.parse(text.slice(start, end + 1)) as unknown;
      return Array.isArray(value) ? (value as DoubanSuggestion[]) : null;
    } catch {
      return null;
    }
  }
}

async function fetchSuggestions(
  env: Env,
  url: string,
  useBrowser: boolean,
  options: RenderOptions
): Promise<{ items: DoubanSuggestion[]; error: string }> {
  try {
    const response = await withThrottle(env, url, throttleForUrl(url), () =>
      fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          Accept: 'application/json',
          Referer: 'https://book.douban.com/',
          Cookie: `bid=${randomBid()}`
        },
        signal: AbortSignal.timeout(10_000)
      })
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const items = (await response.json()) as DoubanSuggestion[];
    return { items: Array.isArray(items) ? items : [], error: '' };
  } catch (error) {
    const directError = error instanceof Error ? error.message : '网络错误';
    if (useBrowser && env.BROWSER) {
      try {
        return { items: parseSuggestJson(await renderText(env, url, options)) || [], error: '' };
      } catch (rendered) {
        return {
          items: [],
          error: `${directError}；浏览器渲染失败：${rendered instanceof Error ? rendered.message : '未知'}`
        };
      }
    }
    return { items: [], error: directError };
  }
}

export async function searchDouban(env: Env, query: MetadataQuery): Promise<MetadataResult | null> {
  const settings = await getSettings(env.DB);
  const useBrowser = settingBool(settings, 'metadata_browser_fallback', true);
  const renderOptions: RenderOptions = {
    waitMs: settingNumber(settings, 'metadata_browser_wait_ms', 1000),
    concurrency: settingNumber(settings, 'metadata_browser_concurrency', 8)
  };

  // 豆瓣联想词对「书名 + 作者」经常返回空，先只用书名查
  const keywords = [query.title, `${query.title} ${query.author}`.trim()].filter(
    (value, index, list) => value && list.indexOf(value) === index
  );
  let suggestions: DoubanSuggestion[] = [];
  let lastError = '';
  for (const keyword of keywords) {
    const result = await fetchSuggestions(
      env,
      `https://book.douban.com/j/subject_suggest?q=${encodeURIComponent(keyword)}`,
      useBrowser,
      renderOptions
    );
    lastError = result.error || lastError;
    if (result.items.length) {
      suggestions = result.items;
      break;
    }
  }
  if (!suggestions.length) {
    if (lastError) throw new Error(`豆瓣请求失败：${lastError}`);
    return null;
  }

  const ranked = suggestions
    .filter(item => item.title)
    .map(item => ({ item, score: scoreCandidate(query, { title: item.title || '', author: item.author_name }) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best || best.score < 0.45) return null;
  const item = best.item;

  let description = '';
  let tags: string[] = [];
  let publisher = '';
  let year = item.year || '';
  let rating: number | null = null;

  if (item.url) {
    const detailUrl = item.url;
    let html = '';
    const page = await withThrottle(env, detailUrl, throttleForUrl(detailUrl), () =>
      fetchText(detailUrl, { headers: { Referer: 'https://book.douban.com/' } }, 12_000, 0)
    );
    if (page.ok) html = page.text;
    else if (useBrowser && env.BROWSER) {
      html = await renderHtml(env, detailUrl, renderOptions).catch(() => '');
    }
    if (html) {
      const ogDescription =
        /<meta[^>]+(?:property|name)=["']og:description["'][^>]+content=["']([^"']*)["']/i.exec(html)?.[1] ||
        /<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']og:description["']/i.exec(html)?.[1] ||
        '';
      description =
        firstMatch(html, /property="v:summary"[^>]*>([\s\S]*?)<\/div>/i) ||
        ogDescription ||
        firstMatch(html, /<meta name="description" content="([^"]*)"/i);
      const info = firstMatch(html, /<div id="info"[^>]*>([\s\S]*?)<\/div>/i);
      publisher = /出版社[:：]\s*([^<\n]+)/.exec(info)?.[1]?.trim() || '';
      year = year || /出版年[:：]\s*(\d{4})/.exec(info)?.[1] || '';
      const ratingText = firstMatch(html, /property="v:average"[^>]*>([^<]+)</i);
      const ratingNumber = Number(ratingText);
      rating = Number.isFinite(ratingNumber) && ratingNumber > 0 ? ratingNumber : null;
      tags = [...html.matchAll(/href="\/tag\/[^"]+"[^>]*>([^<]+)<\/a>/gi)]
        .map(match => cleanText(match[1] || ''))
        .filter(Boolean)
        .slice(0, 8);
    }
  }

  return {
    provider: 'douban',
    title: item.title || query.title,
    author: item.author_name || '',
    description: trimDescription(description),
    coverUrl: normalizeCover(item.pic || ''),
    publisher,
    year,
    category: '其他',
    tags,
    rating,
    detailUrl: item.url || '',
    confidence: Math.min(0.98, best.score + 0.08)
  };
}
