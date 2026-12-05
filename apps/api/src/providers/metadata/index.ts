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

/**
 * 顺序抓取：前一个源成功即停止，避免同一本书同时打多个站点。
 * 例如百科命中后不再请求起点；百科无结果时才回退起点。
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
    try {
      const result = await task.provider(env, query);
      runs.push({ provider: task.name, result, error: result ? null : 'no_match' });
      if (result) break;
    } catch (error) {
      runs.push({
        provider: task.name,
        result: null,
        error: error instanceof Error ? error.message.slice(0, 300) : 'unknown_error'
      });
    }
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
