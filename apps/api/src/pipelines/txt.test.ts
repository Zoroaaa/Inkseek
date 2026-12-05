import { describe, expect, it } from 'vitest';
import { encodeGbk } from '../utils/gbk';
import { decodeText, parseTxt } from './txt';

describe('txt parser', () => {
  it('识别 GBK 编码并切章', () => {
    const text = `书名：测试之书\n作者：测试作者\n\n第一章 开始\n这是第一章正文。\n\n第二章 风起\n这是第二章正文。`;
    const decoded = decodeText(encodeGbk(text));
    expect(decoded.encoding).toBe('gb18030');
    expect(decoded.text).toContain('测试之书');
    expect(decoded.text).toContain('第二章');
  });

  it('解析 UTF-8 文本并提取正文头部元数据', () => {
    const text = `书名：测试之书\n作者：测试作者\n简介：这是一个测试简介。\n\n第一章 开始\n正文内容。`;
    const result = parseTxt(new TextEncoder().encode(text));
    expect(result.encoding).toBe('utf-8');
    expect(result.chapters.length).toBe(1);
    expect(result.sniffed.title).toBe('测试之书');
    expect(result.sniffed.author).toBe('测试作者');
  });
});
