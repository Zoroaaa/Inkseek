import { describe, expect, it } from 'vitest';
import { AI_TAG_VOCABULARY, normalizeTagsToVocabulary, parseTagVocabulary } from '@inkseek/shared';

describe('normalizeTagsToVocabulary', () => {
  it('keeps standard vocabulary tags and maps known synonyms', () => {
    const result = normalizeTagsToVocabulary(['热血', '无敌流', '争霸', '废柴流', '未知自定义标签']);
    expect(result).toEqual(['热血', '无敌文', '争霸流', '废材流']);
  });

  it('deduplicates mapped synonyms and respects custom vocabulary', () => {
    const vocab = parseTagVocabulary('热血, 轻松, 穿越');
    expect(vocab).toEqual(['热血', '轻松', '穿越']);
    const result = normalizeTagsToVocabulary(['搞笑', '幽默', '日常', '穿书', '热血', '系统流'], vocab);
    expect(result).toEqual(['轻松', '穿越', '热血']);
  });

  it('falls back to AI_TAG_VOCABULARY when custom setting is empty', () => {
    expect(parseTagVocabulary('')).toEqual([...AI_TAG_VOCABULARY]);
  });
});
