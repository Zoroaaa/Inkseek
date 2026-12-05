import { describe, expect, it } from 'vitest';
import { extractExternalContent } from './ai';

describe('extractExternalContent', () => {
  it('读取标准 content 字符串', () => {
    expect(
      extractExternalContent({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] })
    ).toBe('OK');
  });

  it('content 为空时兼容 reasoning_content', () => {
    expect(
      extractExternalContent({
        choices: [{ message: { content: '', reasoning_content: '{"title":"测试"}' }, finish_reason: 'stop' }]
      })
    ).toBe('{"title":"测试"}');
  });

  it('兼容 content 数组文本段', () => {
    expect(
      extractExternalContent({
        choices: [{ message: { content: [{ type: 'text', text: 'OK' }, '!'] } }]
      })
    ).toBe('OK!');
  });

  it('空返回报错时带上 finish_reason 便于排查', () => {
    expect(() =>
      extractExternalContent({ choices: [{ message: { content: '' }, finish_reason: 'length' }] })
    ).toThrow(/finish_reason=length/);
  });
});
