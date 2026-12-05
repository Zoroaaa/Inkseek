const CJK_RANGE = /[\u3400-\u9fff\uf900-\ufaff]/;

export function hasCjk(value: string): boolean {
  return CJK_RANGE.test(value);
}

export function normalizeForSearch(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, ' ')
    .replace(/[·・:：\-–—_.,!?()[\]{}'"“”‘’「」『』、。，《》<>/\\|]+/g, ' ')
    .trim();
}

function cjkBigrams(run: string): string[] {
  if (run.length < 2) return [];
  const grams: string[] = [];
  for (let i = 0; i < run.length - 1; i += 1) grams.push(run.slice(i, i + 2));
  return grams;
}

/** 把文本切成中文 2-gram + 英文/数字词，供 FTS5 unicode61 使用。 */
export function searchTokens(value: string): string[] {
  const normalized = normalizeForSearch(value);
  if (!normalized) return [];
  const tokens: string[] = [];
  const parts = normalized.split(' ');
  for (const part of parts) {
    if (!part) continue;
    if (CJK_RANGE.test(part)) {
      // 中英混排时按字符是否 CJK 再切段
      let run = '';
      let latin = '';
      const flushLatin = () => {
        if (latin.length >= 2) tokens.push(latin);
        latin = '';
      };
      const flushRun = () => {
        if (run.length >= 2) tokens.push(...cjkBigrams(run));
        else if (run.length === 1) tokens.push(run);
        run = '';
      };
      for (const char of part) {
        if (CJK_RANGE.test(char)) {
          flushLatin();
          run += char;
        } else {
          flushRun();
          latin += char;
        }
      }
      flushRun();
      flushLatin();
    } else if (part.length >= 2) {
      tokens.push(part);
    } else {
      tokens.push(part);
    }
  }
  return tokens;
}

export interface QueryPlan {
  mode: 'fts' | 'like';
  ftsQuery: string;
  likeTerms: string[];
}

/** 生成 FTS 查询：每个关键词内部 2-gram AND，多个关键词之间 OR；单字关键词回退 LIKE。 */
export function planQuery(keyword: string): QueryPlan {
  const normalized = normalizeForSearch(keyword);
  const terms = normalized.split(' ').filter(Boolean);
  if (!terms.length) return { mode: 'like', ftsQuery: '', likeTerms: [] };

  const likeTerms: string[] = [];
  const ftsTerms: string[] = [];
  let hasSingleChar = false;

  for (const term of terms) {
    const tokens = searchTokens(term);
    if (!tokens.length) continue;
    if (tokens.some(token => token.length === 1)) {
      hasSingleChar = true;
      likeTerms.push(term);
      continue;
    }
    ftsTerms.push(tokens.map(token => `"${token.replace(/"/g, '')}"`).join(' AND '));
  }

  if (hasSingleChar || !ftsTerms.length) {
    return { mode: 'like', ftsQuery: '', likeTerms: terms };
  }
  return { mode: 'fts', ftsQuery: ftsTerms.map(term => `(${term})`).join(' OR '), likeTerms: [] };
}

/** 标题权重最高：重复写入 3 次；作者 2 次；标签/简介 1 次。 */
export function buildBookSearchTokens(input: {
  title: string;
  aliases?: string[];
  author?: string;
  tags?: string[];
  description?: string;
  writingStyle?: string;
}): string {
  const titleTokens = searchTokens(input.title);
  const aliasTokens = (input.aliases || []).flatMap(alias => searchTokens(alias));
  const authorTokens = searchTokens(input.author || '');
  const tagTokens = (input.tags || []).flatMap(tag => searchTokens(tag));
  const styleTokens = searchTokens(input.writingStyle || '');
  const descTokens = searchTokens((input.description || '').slice(0, 600));

  return [
    ...titleTokens,
    ...titleTokens,
    ...titleTokens,
    ...aliasTokens,
    ...aliasTokens,
    ...authorTokens,
    ...authorTokens,
    ...tagTokens,
    ...styleTokens,
    ...descTokens
  ].join(' ');
}
