import type { Env } from '../../types';
import type { MetadataQuery, MetadataResult } from './types';
import { searchQidian } from './qidian';
import { searchBaike } from './baike';

/** 抓取源固定顺序：百度百科优先，失败再回退起点。 */
export type MetadataProviderName = 'qidian' | 'baike';

type ProviderFn = (env: Env, query: MetadataQuery) => Promise<MetadataResult | null>;

const PROVIDERS: Record<MetadataProviderName, ProviderFn> = {
  qidian: searchQidian,
  baike: searchBaike
};

export interface ProviderRun {
  provider: string;
  result: MetadataResult | null;
  error: string | null;
}

/** 校验类错误说明“词条找到了但不属于这本书”，换一个书名变体仍可能命中正确词条。 */
const RETRYABLE_QUERY_ERRORS = new Set(['author_mismatch', 'author_unverified']);

function uniqueQueryTitles(query: MetadataQuery): string[] {
  const titles = [query.title, ...(query.titleVariants || [])]
    .map(title => title.trim())
    .filter(Boolean);
  return [...new Set(titles)].slice(0, 6);
}

/**
 * 顺序抓取：前一个源成功即停止，避免同一本书同时打多个站点。
 * 同一来源会依次尝试书名变体（去注记、卷册后缀、缩写还原），提高不规范书名的命中率。
 */
export async function runMetadataProviders(
  env: Env,
  query: MetadataQuery,
  enabled: string[]
): Promise<ProviderRun[]> {
  const tasks = enabled
    .map(name => ({ name, provider: PROVIDERS[name as MetadataProviderName] }))
    .filter((entry): entry is { name: string; provider: ProviderFn } => Boolean(entry.provider));

  const runs: ProviderRun[] = [];
  for (const task of tasks) {
    let result: MetadataResult | null = null;
    // 只有原书名的错误才用于判断「已有百科数据是否不可信」，变体失败不升级冲突
    let primaryError: string | null = null;
    for (const title of uniqueQueryTitles(query)) {
      const isPrimary = title === query.title;
      try {
        result = await task.provider(env, { ...query, title });
        if (result) break;
        if (isPrimary) primaryError = 'no_match';
        else primaryError ??= 'no_match';
      } catch (caught) {
        const message = caught instanceof Error ? caught.message.slice(0, 300) : 'unknown_error';
        if (isPrimary) primaryError = message;
        else primaryError ??= 'no_match';
        if (!RETRYABLE_QUERY_ERRORS.has(message)) break;
      }
    }
    runs.push({ provider: task.name, result, error: result ? null : primaryError || 'no_match' });
    if (result) break;
  }
  return runs;
}

export const DEFAULT_PROVIDERS = ['baike', 'qidian'];

export function parseProviderSetting(value: string | undefined): string[] {
  if (!value) return DEFAULT_PROVIDERS;
  // 批量初始化时可先关闭抓取（none），入库后再手动重跑补全
  if (/^(none|off|关闭)$/i.test(value.trim())) return [];
  const list = value
    .split(',')
    .map(item => item.trim())
    .filter(item => item in PROVIDERS);
  return list.length ? list : DEFAULT_PROVIDERS;
}
