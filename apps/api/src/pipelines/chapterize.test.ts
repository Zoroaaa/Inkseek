import { describe, expect, it } from 'vitest';
import { chapterize, countWords } from './chapterize';

describe('chapterize', () => {
  it('按第X章切分', () => {
    const text = `前言内容

第一章 开始
这是第一章的正文。
继续正文。

第二章 风起
这是第二章的正文。`;
    const result = chapterize(text);
    expect(result.strategy).toBe('headings');
    expect(result.chapters.length).toBe(2);
    expect(result.chapters[0]?.title).toBe('第一章 开始');
    expect(result.chapters[0]?.content).toContain('继续正文');
    expect(result.chapters[1]?.title).toBe('第二章 风起');
  });

  it('没有章节标题时按节切分', () => {
    const text = Array.from({ length: 40 }, (_, index) => `这是第${index}段内容，`.repeat(60)).join('\n\n');
    const result = chapterize(text);
    expect(result.strategy).toBe('sections');
    expect(result.chapters.length).toBeGreaterThan(1);
    expect(result.chapters[0]?.title).toBe('第1节');
  });

  it('统计中文字数', () => {
    expect(countWords('你好 world 123')).toBe(4);
  });
});
