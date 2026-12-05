import { describe, expect, it } from 'vitest';
import { mapStylesFromTags, normalizeStyles } from './style-mapper';

describe('style mapper', () => {
  it('可信标签映射为固定文风，同义词确定性归一', () => {
    expect(mapStylesFromTags(['搞笑', '轻松', '玄幻'])).toEqual(['轻松', '搞笑']);
    expect(mapStylesFromTags(['热血', '爽文', '升级流'])).toEqual(['热血', '爽文']);
    expect(mapStylesFromTags(['玄幻', '完本'])).toEqual([]);
  });

  it('只保留固定清单内的文风并去重', () => {
    expect(normalizeStyles(['幽默', '搞笑', '热血', '搞笑', '其他'])).toEqual(['搞笑', '热血', '其他']);
  });

  it('最多保留三个文风', () => {
    expect(normalizeStyles(['热血', '轻松', '治愈', '爽文'])).toEqual(['热血', '轻松', '治愈']);
  });
});
