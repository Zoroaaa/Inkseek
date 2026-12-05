import { WRITING_STYLES } from '@inkseek/shared';

/**
 * 可信源标签 → 文风映射。
 * 选项参考起点中文网标签体系中偏风格/基调的标签；映射只做确定性归一，
 * 不把题材词（玄幻、悬疑等）误判成文风。
 */
const STYLE_KEYWORDS: Array<[string, string]> = [
  ['热血', '热血'],
  ['燃', '热血'],
  ['升级流', '爽文'],
  ['爽文', '爽文'],
  ['爽点', '爽文'],
  ['轻松', '轻松'],
  ['欢乐', '轻松'],
  ['日常文', '日常文'],
  ['日常', '日常文'],
  ['搞笑', '搞笑'],
  ['逗比', '搞笑'],
  ['沙雕', '搞笑'],
  ['幽默', '搞笑'],
  ['诙谐', '搞笑'],
  ['吐槽', '吐槽'],
  ['快节奏', '快节奏'],
  ['节奏快', '快节奏'],
  ['冷静', '冷静'],
  ['理智', '冷静'],
  ['冷峻', '冷静'],
  ['智商在线', '智商在线'],
  ['杀伐果断', '杀伐果断'],
  ['果断', '杀伐果断'],
  ['狠辣', '杀伐果断'],
  ['脑洞大', '脑洞大'],
  ['脑洞', '脑洞大'],
  ['思路清奇', '思路清奇'],
  ['清奇', '思路清奇'],
  ['腹黑', '腹黑'],
  ['草根崛起', '草根崛起'],
  ['草根', '草根崛起'],
  ['群像', '群像'],
  ['治愈', '治愈'],
  ['温馨', '治愈'],
  ['温情', '治愈']
];

export function mapStylesFromTags(tags: string[], allowed: readonly string[] = WRITING_STYLES): string[] {
  const found = new Set<string>();
  for (const tag of tags) {
    const value = tag.trim();
    if (!value) continue;
    for (const [keyword, style] of STYLE_KEYWORDS) {
      if (value.includes(keyword)) found.add(style);
    }
  }
  return allowed.filter(style => found.has(style)).slice(0, 3);
}

export function normalizeStyles(values: string[], allowed: readonly string[] = WRITING_STYLES): string[] {
  const found: string[] = [];
  for (const value of values) {
    const style = value.trim();
    if (!allowed.includes(style)) continue;
    if (!found.includes(style)) found.push(style);
    if (found.length >= 3) break;
  }
  return found;
}
