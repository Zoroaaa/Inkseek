export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (value >= 100000000) return `${(value / 100000000).toFixed(1)} 亿`;
  if (value >= 10000) return `${(value / 10000).toFixed(1)} 万`;
  return String(value);
}

export function formatWordCount(words: number): string {
  if (!words) return '—';
  return `${formatNumber(words)}字`;
}

/** 书名归一化：只处理确定性差异，不做同义词/繁简转换，避免续作误合并。 */
export function normalizeTitleKey(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s·・:：\-–—_.,!?()[\]{}'"“”‘’「」『』、。，《》<>/\\|]/g, '');
}

/** 去掉中日韩字符之间的空格，保留英文、数字之间的空格。 */
export function collapseCjkSpaces(value: string): string {
  return value.replace(/([\u3400-\u4dbf\u4e00-\u9fff])\s+(?=[\u3400-\u4dbf\u4e00-\u9fff])/g, '$1');
}

const ROMAN_VALUES: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12
};
const CJK_DIGITS: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
};

function toArabicNumber(raw: string): number | null {
  if (/^\d{1,3}$/.test(raw)) return Number(raw);
  const roman = raw.toUpperCase();
  if (ROMAN_VALUES[roman] !== undefined) return ROMAN_VALUES[roman]!;
  if (raw === '十') return 10;
  if (/^十[一二三四五六七八九]$/.test(raw)) return 10 + CJK_DIGITS[raw[1]!]!;
  if (/^[一二三四五六七八九]十$/.test(raw)) return CJK_DIGITS[raw[0]!]! * 10;
  if (/^[一二三四五六七八九]十[一二三四五六七八九]$/.test(raw)) {
    return CJK_DIGITS[raw[0]!]! * 10 + CJK_DIGITS[raw[2]!]!;
  }
  if (CJK_DIGITS[raw] !== undefined) return CJK_DIGITS[raw]!;
  return null;
}

/**
 * 识别疑似不规范的书名：拼音缩写/错字混写、卷册罗马数字、括号注记等。
 * 只用于后台问题扫描与触发补全，不会直接据此改写书名。
 */
export function isSuspiciousTitle(title: string): boolean {
  const value = title.trim();
  if (!value) return false;
  // 括号注记通常不是官方书名的一部分
  if (/[（(【\[]/.test(value)) return true;
  // 只有小写拉丁字母与中文直接混排才视为拆字/缩写；斗罗大陆II、坏蛋是怎样炼成的Ⅰ 这类官方卷册标记不误判
  if (/[\u3400-\u4dbf\u4e00-\u9fff][a-z]|[a-z][\u3400-\u4dbf\u4e00-\u9fff]/.test(value)) return true;
  // 空格分隔的单个/两个小写字母（如「全 z 法 s」）
  if (/[\u3400-\u4dbf\u4e00-\u9fff]\s+[a-z]{1,2}(?:\s|$)/.test(value)) return true;
  const singleLetterTokens = value.split(/\s+/).filter(token => /^[a-z]{1,2}$/.test(token)).length;
  return singleLetterTokens >= 2;
}

/**
 * 生成可信源检索用的书名变体：去括号注记、去卷册后缀、罗马数字转阿拉伯数字。
 * 返回顺序保持“最可能命中”的优先级，原书名始终在第一位，由调用方决定是否跳过。
 */
export function buildTitleSearchVariants(title: string): string[] {
  const variants: string[] = [];
  const add = (value: string) => {
    const cleaned = collapseCjkSpaces(value)
      .replace(/^[\s·・:：\-–—_.,!?;；]+|[\s·・:：\-–—_.,!?;；]+$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (cleaned && !variants.includes(cleaned)) variants.push(cleaned);
  };
  const original = collapseCjkSpaces(title).trim();
  if (!original) return variants;
  add(original);
  add(original.replace(/\s+/g, ''));

  const withoutBrackets = original
    .replace(/[（(【\[][^）)】\]]*[）)】\]]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (withoutBrackets) {
    add(withoutBrackets);
    add(withoutBrackets.replace(/\s+/g, ''));
  }

  // NFKC 会把 Ⅰ/Ⅱ 转成 I/II，全角数字转半角，便于统一解析卷册后缀
  const normalizedBase = (withoutBrackets || original).normalize('NFKC');
  const suffixPatterns = [
    /^(.*?)(?:第\s*)?([0-9]{1,3}|[IVX]{1,5}|[一二三四五六七八九十]{1,3})\s*[部卷册集篇]$/i,
    /^(.*?)[\s·・:：\-–—_]*([0-9]{1,3}|[IVX]{1,5}|[一二三四五六七八九十]{1,3})$/i
  ];
  for (const pattern of suffixPatterns) {
    const matched = pattern.exec(normalizedBase);
    if (!matched) continue;
    const head = (matched[1] || '').replace(/[\s·・:：\-–—_]+$/, '').trim();
    const suffix = matched[2] || '';
    const number = toArabicNumber(suffix);
    if (!head || number === null || head.length < 2) continue;
    // 拉丁字母后缀只认「中文字符 + 罗马数字卷册」，避免把 WiFi 这类词尾当成卷册
    if (/^[IVX]+$/i.test(suffix) && !/[\u3400-\u4dbf\u4e00-\u9fff]$/.test(head)) continue;
    // 第一卷通常就是主词条；第二卷起只查带数字的词条，避免拿前作数据填到续作上
    if (number > 1) {
      add(`${head}${number}`);
    } else {
      add(head);
      add(`${head}${number}`);
    }
  }

  // 括号里可能是别名（酒神（阴阳冕）），排除版本、系列与卷册说明
  for (const match of original.matchAll(/[（(【\[]([^）)】\]]{2,40})[）)】\]]/g)) {
    const content = (match[1] || '').trim();
    if (!content) continue;
    if (/系列|第[一二三四五六七八九十\d]+[部卷册集篇]|全本|完结|精校|校对|出版|作者|著|合集|全集/.test(content)) {
      continue;
    }
    add(content);
  }

  return variants;
}

export function formatDate(timestamp: number | null | undefined): string {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
