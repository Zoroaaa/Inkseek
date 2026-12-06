import { describe, expect, it } from 'vitest';
import { parseFilename, sniffMetadataFromText } from './filename';

describe('parseFilename', () => {
  it('解析书名号 + 作者标签 + 精校版后缀', () => {
    const result = parseFilename('《斗破苍穹》作者：天蚕土豆 精校版.txt');
    expect(result.title).toBe('斗破苍穹');
    expect(result.author).toBe('天蚕土豆');
    expect(result.serialStatus).toBe('unknown');
    expect(result.confidence).toBeGreaterThan(0.9);
  });

  it('解析前置方括号作者与完结后缀', () => {
    const result = parseFilename('[天蚕土豆]斗破苍穹(完结).epub');
    expect(result.title).toBe('斗破苍穹');
    expect(result.author).toBe('天蚕土豆');
    expect(result.serialStatus).toBe('completed');
  });

  it('解析分隔符格式', () => {
    const result = parseFilename('大奉打更人 - 卖报小郎君 - 校对全本.txt');
    expect(result.title).toBe('大奉打更人');
    expect(result.author).toBe('卖报小郎君');
  });

  it('解析中文作者标签 + 多后缀', () => {
    const result = parseFilename('赘婿 作者：愤怒的香蕉 精校版 全本.txt');
    expect(result.title).toBe('赘婿');
    expect(result.author).toBe('愤怒的香蕉');
    expect(result.serialStatus).toBe('completed');
  });

  it('没有作者时仍能识别书名', () => {
    const result = parseFilename('诡秘之主 精校版.txt');
    expect(result.title).toBe('诡秘之主');
    expect(result.author).toBe('');
    expect(result.confidence).toBeLessThan(0.8);
  });

  it('去掉中日韩字符之间的空格', () => {
    const result = parseFilename('轮 回 乐 园.txt');
    expect(result.title).toBe('轮回乐园');
  });
});

describe('sniffMetadataFromText', () => {
  it('从正文头部提取书名/作者/简介', () => {
    const sniffed = sniffMetadataFromText('书名： test\n作者：某某\n简介：这是一个简介。\n第一章 开始');
    expect(sniffed.title).toContain('test');
    expect(sniffed.author).toBe('某某');
    expect(sniffed.description).toContain('这是一个简介');
  });
});
