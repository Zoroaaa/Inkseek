import { describe, expect, it } from 'vitest';
import { detectEdition, normalizeEdition } from './edition';

describe('edition detection', () => {
  it('精校/校对/精校完本统一为精校版', () => {
    expect(detectEdition('《这游戏也太真实了》（精校版全本）.txt')).toBe('精校版');
    expect(detectEdition('书名 校对版.txt')).toBe('精校版');
    expect(detectEdition('书名 精校完本.txt')).toBe('精校版');
    expect(detectEdition('书名（精校全本）.epub')).toBe('精校版');
  });

  it('普通文件名不追加版本', () => {
    expect(detectEdition('这游戏也太真实了 - 晨星LL.txt')).toBe('');
    expect(detectEdition('书名（全本）.txt')).toBe('');
  });

  it('AI 返回的版本名会校验归一', () => {
    expect(normalizeEdition('精校版')).toBe('精校版');
    expect(normalizeEdition('未删减')).toBe('未删减版');
    expect(normalizeEdition('随便写的版本')).toBe('');
    expect(normalizeEdition('')).toBe('');
  });
});
