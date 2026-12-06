import { describe, expect, it } from 'vitest';
import { buildExternalRequestModes, extractExternalContent } from './ai';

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

describe('buildExternalRequestModes', () => {
  it('JSON 任务关闭思考时按 full → json → plain 降级', () => {
    expect(buildExternalRequestModes(true, true)).toEqual(['full', 'json', 'plain']);
  });

  it('非 JSON 任务只关闭思考，不强制 JSON 输出', () => {
    expect(buildExternalRequestModes(false, true)).toEqual(['thinking', 'plain']);
  });

  it('不支持思考参数时只尝试 JSON 与普通模式', () => {
    expect(buildExternalRequestModes(true, false)).toEqual(['json', 'plain']);
    expect(buildExternalRequestModes(false, false)).toEqual(['plain']);
  });
});
