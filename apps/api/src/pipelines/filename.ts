/**
 * 文件名解析：规则优先，低置信度交给 AI。规则只做确定性清洗，不猜测题材。
 * 典型输入：《斗破苍穹》作者：天蚕土豆 精校版.txt、[天蚕土豆]斗破苍穹(完结).epub
 */

import { collapseCjkSpaces } from '@inkseek/shared';

export interface FilenameParseResult {
  title: string;
  author: string;
  aliases: string[];
  volume: string;
  serialStatus: 'completed' | 'ongoing' | 'unknown';
  tags: string[];
  confidence: number;
  evidence: string[];
}

const NOISE_PATTERNS = [
  /[（(【\[]\s*(?:精校版?|精校|校对版?|全本|完结|已完结|未删减|无删减|典藏版?|珍藏版?|全集|合集|txt|epub|电子书|最新章节|全本精校|精校全本|校对全本)\s*[）)】\]]/gi,
  /[（(【\[]\s*(?:全?\d+[-~至到]\d+章|第?\d+[-~至到]\d+章|共\d+章)\s*[）)】\]]/gi,
  /(?:精校版?|精校|校对版?|全本|完结|未删减|无删减|典藏版?|珍藏版?|txt|epub|电子书)$/gi
];

const AUTHOR_LABEL = /(?:作者|著者|作家|著)\s*[:：]\s*([^\s_\-—|/\\【】()（）《》]{1,20})/;
const QUOTED_TITLE = /《([^》]{1,80})》/;

function cleanSegment(value: string): string {
  return value
    .replace(/^[\s\-—–_|/\\]+|[\s\-—–_|/\\]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function stripNoise(value: string): string {
  let output = value;
  let previous = '';
  while (output !== previous) {
    previous = output;
    for (const pattern of NOISE_PATTERNS) output = output.replace(pattern, '');
    output = output.replace(/[\s\-—–_|/\\]+$/g, '');
  }
  return output;
}

function looksLikeAuthor(segment: string): boolean {
  if (!segment) return false;
  if (segment.length > 12) return false;
  if (/[《》（）()【】]/.test(segment)) return false;
  if (/第\d+[章节回卷]/.test(segment)) return false;
  return true;
}

/** 作者段去掉版本/备注括号，避免「作者（另一份）」变成两个作者。 */
function cleanAuthor(value: string): string {
  return cleanSegment(value.replace(/[（(【\[][^）)】\]]{0,20}[）)】\]]/g, ' '));
}

export function parseFilename(filename: string): FilenameParseResult {
  const evidence: string[] = [];
  let name = filename.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ').trim();
  const original = name;

  const quoted = QUOTED_TITLE.exec(name);
  let title = quoted?.[1]?.trim() || '';
  if (title) evidence.push('《》书名');

  const authorMatch = AUTHOR_LABEL.exec(name);
  let author = authorMatch?.[1]?.trim() || '';
  if (author) evidence.push('作者标签');
  if (author) {
    author = author.replace(/[（(【\[]/g, '').trim();
    name = name.replace(authorMatch![0], ' ');
  }

  // [作者]书名 或 【作者】书名：仅当括号内容短且不是版本说明时视为作者
  const leadingBracket = /^\s*[【\[]([^】\]]{1,12})[】\]]\s*(.+)$/.exec(name);
  if (!author && leadingBracket?.[1] && looksLikeAuthor(leadingBracket[1])) {
    author = cleanSegment(leadingBracket[1]);
    name = leadingBracket[2] || name;
    evidence.push('前置方括号作者');
  }

  name = stripNoise(name);
  if (quoted) name = name.replace(quoted[0], ' ');

  const segments = name
    .split(/\s*(?:[-—–|｜/／]|_)\s*/)
    .map(cleanSegment)
    .filter(Boolean);

  if (!title) {
    if (segments.length >= 2) {
      // 中文小说文件名绝大多数是「书名 - 作者」，默认按顺序取，不再用「最长片段=书名」的启发式
      const first = segments[0] || '';
      const second = segments[1] || '';
      const firstIsAuthorLabel = /^(?:作者|著者|作家|著)\s*[:：]?/.test(first);
      title = firstIsAuthorLabel ? second : first;
      if (!author) {
        const candidates = firstIsAuthorLabel ? [first, ...segments.slice(2)] : segments.slice(1);
        const candidate = candidates.find(segment => looksLikeAuthor(segment) && segment !== title);
        if (candidate) {
          author = cleanAuthor(candidate);
          evidence.push('分隔符作者');
        }
      }
      evidence.push('分隔符书名');
    } else {
      title = cleanSegment(name);
    }
  }

  // 仍未拿到书名时，剥掉括号内容后取最长片段
  if (!title) {
    const fallback = cleanSegment(
      name.replace(/[（(【\[][^）)】\]]{0,20}[）)】\]]/g, ' ')
    );
    title = fallback || original;
  }

  title = cleanSegment(title)
    .replace(/^作者\s*[:：]?/, '')
    .replace(/作者\s*[:：].*$/, '')
    .replace(/[（(【\[]\s*$/, '')
    .slice(0, 120)
    .trim();

  // 常见反向：作者 - 书名（第一段很短、最后一段明显更长）
  if (author && segments.length >= 2 && segments[0] === author && segments[1] && segments[1].length > author.length) {
    title = segments[1];
  }

  if (!title) title = original.slice(0, 120);
  title = collapseCjkSpaces(title);
  author = collapseCjkSpaces(author.trim());

  const serialStatus: FilenameParseResult['serialStatus'] = /[（(【\[]?(?:已?完结|全本|完本)[）)】\]]?/.test(
    original
  )
    ? 'completed'
    : /连载中|连载|更新中/.test(original)
      ? 'ongoing'
      : 'unknown';

  const aliases = [quoted?.[1] || '', original]
    .map(item => item.trim())
    .filter(item => item && item !== title);

  const confidence = (() => {
    if (quoted && author) return 0.96;
    if (quoted) return 0.82;
    if (author && segments.length >= 2) return 0.88;
    if (author) return 0.78;
    if (segments.length >= 2) return 0.62;
    return 0.45;
  })();

  return {
    title,
    author,
    aliases: [...new Set(aliases)].slice(0, 5),
    volume: '',
    serialStatus,
    tags: [],
    confidence,
    evidence
  };}

export interface SniffedMetadata {
  title: string;
  author: string;
  description: string;
}

/** 从正文头部嗅探“书名/作者/简介”，用于文件名缺信息时补位。 */
export function sniffMetadataFromText(text: string): SniffedMetadata {
  const head = text.slice(0, 12_000).replace(/\r\n?/g, '\n');
  const title =
    /(?:书\s*名|作品名称?|小说名称?)\s*[:：]\s*([^\n]{1,80})/.exec(head)?.[1]?.trim() || '';
  const author =
    /(?:作\s*者|著\s*者|作家)\s*[:：]\s*([^\n]{1,40})/.exec(head)?.[1]?.trim() || '';
  const descriptionRaw =
    /(?:内容简介|作品简介|简\s*介)\s*[:：]\s*([\s\S]{10,800})/.exec(head)?.[1]?.trim() || '';
  const description = descriptionRaw
    .split(/\n\s*(?:第[0-9一二三四五六七八九十百]+[章节回]|正文|卷一|Chapter)/)[0]
    ?.replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, 600) || '';

  return {
    title: collapseCjkSpaces(title.replace(/[《》]/g, '').trim()),
    author: collapseCjkSpaces(author.replace(/[《》]/g, '').trim()),
    description
  };
}
