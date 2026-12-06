import { describe, expect, it } from 'vitest';
import { buildTitleSearchVariants, isSuspiciousTitle } from '@inkseek/shared';

describe('isSuspiciousTitle', () => {
  it('识别拼音缩写、单字母混写与括号注记', () => {
    expect(isSuspiciousTitle('海贼王之mcgs')).toBe(true);
    expect(isSuspiciousTitle('全 z 法 s')).toBe(true);
    expect(isSuspiciousTitle('韩y之g影j错')).toBe(true);
    expect(isSuspiciousTitle('文y帝g')).toBe(true);
    expect(isSuspiciousTitle('六迹之梦魇宫（六迹系列第二部）')).toBe(true);
  });

  it('不误判官方书名与卷册标记', () => {
    expect(isSuspiciousTitle('诡秘之主')).toBe(false);
    expect(isSuspiciousTitle('轮回乐园')).toBe(false);
    expect(isSuspiciousTitle('大奉打更人')).toBe(false);
    expect(isSuspiciousTitle('斗罗大陆II绝世唐门')).toBe(false);
    expect(isSuspiciousTitle('坏蛋是怎样炼成的Ⅰ')).toBe(false);
  });
});

describe('buildTitleSearchVariants', () => {
  it('去掉括号注记并保留可能的别名', () => {
    const variants = buildTitleSearchVariants('六迹之梦魇宫（六迹系列第二部）');
    expect(variants).toContain('六迹之梦魇宫');
    expect(variants).not.toContain('六迹系列第二部');

    expect(buildTitleSearchVariants('酒神（阴阳冕）')).toEqual(
      expect.arrayContaining(['酒神', '阴阳冕'])
    );
  });

  it('卷册罗马数字转阿拉伯数字，第二卷优先带数字', () => {
    const first = buildTitleSearchVariants('坏蛋是怎样炼成的Ⅰ');
    expect(first).toEqual(expect.arrayContaining(['坏蛋是怎样炼成的', '坏蛋是怎样炼成的1']));
    expect(first.indexOf('坏蛋是怎样炼成的')).toBeLessThan(first.indexOf('坏蛋是怎样炼成的1'));

    const second = buildTitleSearchVariants('坏蛋是怎样炼成的Ⅱ');
    expect(second[1]).toBe('坏蛋是怎样炼成的2');
  });
});
