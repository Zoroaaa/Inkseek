import type { Env } from '../../types';
import type { MetadataQuery, MetadataResult } from './types';
import { searchQidian } from './qidian';
import { searchDouban } from './douban';
import { searchBaike } from './baike';

/** 只接入可信源：起点（官方）、豆瓣读书、百度百科。 */
export type MetadataProviderName = 'qidian' | 'douban' | 'baike';

type ProviderFn = (env: Env, query: MetadataQuery) => Promise<MetadataResult | null>;

const PROVIDERS: Record<MetadataProviderName, ProviderFn> = {
  qidian: searchQidian,
  douban: searchDouban,
  baike: searchBaike
};

export interface ProviderRun {
  provider: string;
  result: MetadataResult | null;
  error: string | null;
}

/** 并行抓取，单源超时互不影响；Queue 并发 3，整体压力仍可控。 */
export async function runMetadataProviders(
  env: Env,
  query: MetadataQuery,
  enabled: string[]
): Promise<ProviderRun[]> {
  const tasks = enabled
    .map(name => ({ name, provider: PROVIDERS[name as MetadataProviderName] }))
    .filter((entry): entry is { name: string; provider: ProviderFn } => Boolean(entry.provider));

  const settled = await Promise.allSettled(tasks.map(entry => entry.provider(env, query)));
  return tasks.map((entry, index) => {
    const outcome = settled[index];
    if (outcome?.status === 'fulfilled') {
      return { provider: entry.name, result: outcome.value, error: outcome.value ? null : 'no_match' };
    }
    return {
      provider: entry.name,
      result: null,
      error:
        outcome?.status === 'rejected'
          ? outcome.reason instanceof Error
            ? outcome.reason.message.slice(0, 300)
            : 'unknown_error'
          : 'unknown_error'
    };
  });
}

const DEFAULT_PROVIDERS = ['qidian', 'douban', 'baike'];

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
