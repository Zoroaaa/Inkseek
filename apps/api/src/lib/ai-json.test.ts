import { describe, expect, it } from 'vitest';
import { extractJson } from '../providers/ai';

describe('extractJson', () => {
  it('兼容 Markdown 代码块与前后解释文字', () => {
    expect(extractJson('```json\n{"title":"文娱帝国","author":"我最白"}\n```')).toEqual({
      title: '文娱帝国',
      author: '我最白'
    });
    expect(extractJson('好的，结果如下：\n{"title":"文娱帝国"}\n以上。')).toEqual({
      title: '文娱帝国'
    });
  });

  it('修复末尾多余逗号并截取第一个完整对象', () => {
    expect(extractJson('{"category":"都市","tags":["娱乐"],}')).toEqual({
      category: '都市',
      tags: ['娱乐']
    });
    expect(extractJson('{"a":{"b":1}} 补充说明 {"c":2}')).toEqual({ a: { b: 1 } });
  });

  it('无法解析时返回 null', () => {
    expect(extractJson('抱歉，我无法处理这个请求')).toBeNull();
    expect(extractJson('')).toBeNull();
  });
});
