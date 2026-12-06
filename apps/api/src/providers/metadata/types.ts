import { normalizeTitleKey } from '@inkseek/shared';
import { stripFootnotes } from '../../lib/text';

export interface MetadataResult {
  provider: string;
  title: string;
  author: string;
  description: string;
  coverUrl: string;
  publisher: string;
  year: string;
  category: string;
  tags: string[];
  rating: number | null;
  detailUrl: string;
  firstPublishedAt: number | null;
  completedAt: number | null;
  confidence: number;
}

export interface MetadataQuery {
  title: string;
  author: string;
  /** 正文识别出的主角名；没有作者时用于校验百科词条是否同一本书。 */
  protagonist?: string;
  /** 书名注记/卷册/缩写还原后的候选检索词，按优先级排列。 */
  titleVariants?: string[];
}

function bigrams(value: string): Set<string> {
  const normalized = normalizeTitleKey(value);
  const grams = new Set<string>();
  if (normalized.length <= 2) {
    if (normalized) grams.add(normalized);
    return grams;
  }
  for (let i = 0; i < normalized.length - 1; i += 1) grams.add(normalized.slice(i, i + 2));
  return grams;
}

/** 标题相似度：2-gram Jaccard，足够过滤“同名不同书”和搜索结果噪音。 */
export function titleSimilarity(query: string, candidate: string): number {
  const a = bigrams(query);
  const b = bigrams(candidate);
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const gram of a) if (b.has(gram)) intersection += 1;
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function authorSimilarity(query: string, candidate: string): number {
  const a = normalizeTitleKey(query);
  const b = normalizeTitleKey(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.8;
  return 0;
}

export function scoreCandidate(query: MetadataQuery, candidate: { title: string; author?: string }): number {
  const titleScore = titleSimilarity(query.title, candidate.title);
  const authorScore = query.author && candidate.author ? authorSimilarity(query.author, candidate.author) : 0;
  return titleScore * 0.75 + authorScore * 0.25;
}

export function trimDescription(value: string, limit = 1200): string {
  return stripFootnotes(value.replace(/\s+/g, ' ').replace(/^关于[^：]{0,20}：/, ''))
    .trim()
    .slice(0, limit);
}
