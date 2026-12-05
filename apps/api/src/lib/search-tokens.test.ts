import { describe, expect, it } from 'vitest';
import { buildBookSearchTokens, planQuery, searchTokens } from './search-tokens';

describe('searchTokens', () => {
  it('中文按双字切分', () => {
    expect(searchTokens('斗破苍穹')).toEqual(['斗破', '破苍', '苍穹']);
  });

  it('中英混排保留英文词', () => {
    const tokens = searchTokens('斗破苍穹 code');
    expect(tokens).toContain('斗破');
    expect(tokens).toContain('code');
  });

  it('书名 token 权重更高（重复写入）', () => {
    const tokens = buildBookSearchTokens({ title: '斗破苍穹', author: '天蚕土豆', tags: ['玄幻'] });
    const matches = tokens.split(' ').filter(token => token === '斗破');
    expect(matches.length).toBe(3);
  });
});

describe('planQuery', () => {
  it('多字中文生成 FTS 查询', () => {
    const plan = planQuery('斗破苍穹');
    expect(plan.mode).toBe('fts');
    expect(plan.ftsQuery).toContain('"斗破"');
    expect(plan.ftsQuery).toContain('AND');
  });

  it('单字回退 LIKE', () => {
    const plan = planQuery('斗');
    expect(plan.mode).toBe('like');
    expect(plan.likeTerms).toContain('斗');
  });

  it('多个关键词之间 OR', () => {
    const plan = planQuery('斗破 土豆');
    expect(plan.mode).toBe('fts');
    expect(plan.ftsQuery).toContain('OR');
  });
});
