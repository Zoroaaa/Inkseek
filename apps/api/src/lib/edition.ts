/** 版本标记归一：精校/校对/精校完本 等统一为「精校版」 */
const EDITION_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /(?:精\s*校|校\s*对)(?:版|全本|完本|版全本|版完本)?/i, label: '精校版' },
  { pattern: /(?:未|无)\s*删\s*减(?:版|本)?/i, label: '未删减版' },
  { pattern: /(?:修\s*订)(?:版|本)?/i, label: '修订版' },
  { pattern: /(?:典\s*藏|珍\s*藏)(?:版|本)?/i, label: '典藏版' },
  { pattern: /(?:插\s*图)(?:版|本)?/i, label: '插图版' },
  { pattern: /(?:彩\s*图)(?:版|本)?/i, label: '彩图版' },
  { pattern: /完\s*整(?:版|本)/i, label: '完整版' }
];

export const EDITION_LABELS = EDITION_RULES.map(rule => rule.label);

/** 从原始文件名/书名中识别版本标记；识别不到返回空字符串 */
export function detectEdition(...sources: Array<string | null | undefined>): string {
  for (const source of sources) {
    if (!source) continue;
    for (const rule of EDITION_RULES) {
      if (rule.pattern.test(source)) return rule.label;
    }
  }
  return '';
}

/** 校验 AI 返回的版本名，只保留规范标签 */
export function normalizeEdition(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  return EDITION_LABELS.includes(trimmed) ? trimmed : detectEdition(trimmed);
}
