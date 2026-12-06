import { safeJsonParse } from '@inkseek/shared';
import type { Env } from '../types';
import { coverUrl } from '../repositories/books';
import { authorSimilarity } from '../providers/metadata/types';
import { collapseCjkSpaces, isSuspiciousTitle, buildTitleSearchVariants } from '@inkseek/shared';
import { enqueueJob } from './jobs';

export type DataIssueSeverity = 'error' | 'warning';

export interface DataIssueItem {
  bookId: string;
  title: string;
  authorName: string | null;
  coverUrl: string;
  status: string;
  issue: string;
  detail: string;
  updatedAt: number;
  /** 是否进入「一键重跑」；多次重跑仍无进展或字段已锁定的书保留展示但不再自动入队。 */
  retryable: boolean;
  /** 已执行的补全次数，用于判断是否停止自动重跑。 */
  retries: number;
}

/** 前端只需要规则元信息；scan 仅在服务端使用。 */
export interface DataIssueRuleInfo {
  id: string;
  label: string;
  description: string;
  severity: DataIssueSeverity;
  action: 're-enrich' | 're-parse';
}

interface ScanResult {
  items: DataIssueItem[];
  total: number;
}

interface DataIssueRule extends DataIssueRuleInfo {
  scan: (env: Env, page: number, pageSize: number) => Promise<ScanResult>;
}

interface IssueBookRow {
  id: string;
  title: string;
  author_name: string | null;
  cover_key: string | null;
  status: string;
  updated_at: number;
  field_locks?: string | null;
  baike_result?: string | null;
  enrich_attempts?: number | null;
}

/** 作者类规则需要解析 enrichment_runs 的 JSON，一次最多扫描这么多本。 */
const AUTHOR_SCAN_LIMIT = 5000;
/** 持续性问题连续补全这么多次仍无进展后，不再进入一键重跑，避免反复请求可信源与 AI。 */
const PERSISTENT_ISSUE_RETRY_LIMIT = 3;

function toItem(
  row: IssueBookRow,
  issue: string,
  detail: string,
  extra: { retryable?: boolean; retries?: number } = {}
): DataIssueItem {
  return {
    bookId: row.id,
    title: row.title,
    authorName: row.author_name,
    coverUrl: coverUrl(row.cover_key),
    status: row.status,
    issue,
    detail,
    updatedAt: row.updated_at,
    retryable: extra.retryable ?? true,
    retries: extra.retries ?? 0
  };
}

async function scanBaikeCovers(env: Env, page: number, pageSize: number): Promise<ScanResult> {
  const where =
    "b.merged_into IS NULL AND cc.source = 'baike' AND cc.source_url LIKE '%cms/static/baike.png%'";
  const count = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM books b
     JOIN cover_candidates cc ON cc.book_id = b.id AND cc.cover_key = b.cover_key
     WHERE ${where}`
  ).first<{ count: number }>();
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     JOIN cover_candidates cc ON cc.book_id = b.id AND cc.cover_key = b.cover_key
     WHERE ${where}
     ORDER BY b.updated_at DESC LIMIT ? OFFSET ?`
  )
    .bind(pageSize, (page - 1) * pageSize)
    .all<IssueBookRow>();
  return {
    items: rows.results.map(row => toItem(row, 'baike_cover', '当前封面是百度百科站点 logo')),
    total: count?.count ?? 0
  };
}

/** 没有真实封面：cover_key 为空，或只有补全阶段生成的 SVG 占位封面。 */
async function scanMissingCovers(env: Env, page: number, pageSize: number): Promise<ScanResult> {
  const where =
    "b.merged_into IS NULL AND b.status != 'archived' AND (b.cover_key IS NULL OR b.cover_key = '' OR b.cover_source = 'generated' OR b.cover_key LIKE 'covers/%/generated.svg')";
  const count = await env.DB.prepare(`SELECT COUNT(*) AS count FROM books b WHERE ${where}`).first<{
    count: number;
  }>();
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at, b.field_locks,
       (SELECT COUNT(*) FROM enrichment_runs e WHERE e.book_id = b.id AND e.stage = 'finalize') AS enrich_attempts
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     WHERE ${where}
     ORDER BY b.updated_at DESC LIMIT ? OFFSET ?`
  )
    .bind(pageSize, (page - 1) * pageSize)
    .all<IssueBookRow>();

  return {
    items: rows.results.map(row => {
      const locks = safeJsonParse<string[]>(row.field_locks || '[]', []);
      const retries = row.enrich_attempts || 0;
      const coverLocked = locks.includes('cover');
      const exhausted = retries >= PERSISTENT_ISSUE_RETRY_LIMIT;
      const base = row.cover_key ? '当前只有旧的占位封面' : '当前没有真实封面';
      const detail = coverLocked
        ? `${base}；封面字段已锁定，请先在书籍编辑页解锁封面再重跑`
        : exhausted
          ? `${base}；已重跑 ${retries} 次仍未找到真实封面，已停止自动重跑，可单本手动重跑`
          : `${base}；重跑补全会重新抓取真实封面，获取后自动替换`;
      return toItem(row, 'missing_cover', detail, {
        retryable: !coverLocked && !exhausted,
        retries
      });
    }),
    total: count?.count ?? 0
  };
}

async function scanBaikeAuthors(
  env: Env,
  rule: 'baike_author_mismatch' | 'baike_author_unverified',
  page: number,
  pageSize: number
): Promise<ScanResult> {
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at, e.result AS baike_result
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     JOIN enrichment_runs e ON e.id = (
       SELECT id FROM enrichment_runs
       WHERE book_id = b.id AND stage = 'metadata' AND provider = 'baike' AND status = 'ok'
       ORDER BY created_at DESC LIMIT 1
     )
     WHERE b.merged_into IS NULL
       AND b.metadata LIKE '%baike.baidu.com%'
     ORDER BY b.updated_at DESC
     LIMIT ?`
  )
    .bind(AUTHOR_SCAN_LIMIT)
    .all<IssueBookRow>();

  const matched: DataIssueItem[] = [];
  for (const row of rows.results) {
    const result = safeJsonParse<{ author?: string }>(row.baike_result || '{}', {});
    const baikeAuthor = (result.author || '').trim();
    const bookAuthor = (row.author_name || '').trim();
    if (rule === 'baike_author_mismatch') {
      // 两边都有作者且相似度不足，才是明确的作者不符
      if (!bookAuthor || !baikeAuthor) continue;
      if (authorSimilarity(bookAuthor, baikeAuthor) >= 0.5) continue;
      matched.push(toItem(row, rule, `百科作者：${baikeAuthor}；书籍作者：${bookAuthor}`));
    } else {
      // 任意一边缺作者，都无法确认词条归属
      if (bookAuthor && baikeAuthor) continue;
      matched.push(toItem(row, rule, bookAuthor ? '百科词条没有作者，无法校验' : '书籍没有作者，无法校验'));
    }
  }

  const start = (page - 1) * pageSize;
  return { items: matched.slice(start, start + pageSize), total: matched.length };
}

/** 书名中日韩字符之间带空格（例如「轮 回 乐 园」），重跑补全会规范书名。 */
async function scanCjkTitleSpaces(env: Env, page: number, pageSize: number): Promise<ScanResult> {
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     WHERE b.merged_into IS NULL AND b.status != 'archived' AND b.title LIKE '% %'
     ORDER BY b.updated_at DESC
     LIMIT 5000`
  ).all<IssueBookRow>();
  const matched = rows.results.filter(row => collapseCjkSpaces(row.title) !== row.title);
  const start = (page - 1) * pageSize;
  return {
    items: matched
      .slice(start, start + pageSize)
      .map(row => toItem(row, 'title_cjk_spaces', `当前书名：${row.title}`)),
    total: matched.length
  };
}

/** 书名疑似含拼音缩写、错字混写、卷册标记或多余注记，可信源往往搜不到。 */
async function scanSuspiciousTitles(env: Env, page: number, pageSize: number): Promise<ScanResult> {
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     WHERE b.merged_into IS NULL AND b.status != 'archived'
       AND (
         b.title LIKE '%（%' OR b.title LIKE '%(%' OR b.title LIKE '%【%' OR b.title LIKE '%[%'
         OR b.title GLOB '*[A-Za-z]*'
         OR b.title LIKE '%Ⅰ%' OR b.title LIKE '%Ⅱ%' OR b.title LIKE '%Ⅲ%'
         OR b.title LIKE '%Ⅳ%' OR b.title LIKE '%Ⅴ%' OR b.title LIKE '%Ⅵ%'
         OR b.title LIKE '%Ⅶ%' OR b.title LIKE '%Ⅷ%' OR b.title LIKE '%Ⅸ%'
         OR b.title LIKE '%Ⅹ%'
       )
     ORDER BY b.updated_at DESC
     LIMIT 5000`
  ).all<IssueBookRow>();
  const matched = rows.results.filter(row => isSuspiciousTitle(row.title));
  const start = (page - 1) * pageSize;
  return {
    items: matched.slice(start, start + pageSize).map(row => {
      const suggestions = buildTitleSearchVariants(row.title)
        .filter(variant => variant !== row.title && !isSuspiciousTitle(variant))
        .slice(0, 3);
      const detail = suggestions.length
        ? `疑似含缩写、注记或卷册标记；可尝试检索：${suggestions.join('、')}。重跑补全命中可信源后会自动更正书名`
        : '疑似含拼音缩写、错字或异常符号；重跑补全会结合正文识别规范书名，命中可信源后自动更正';
      return toItem(row, 'title_suspicious', detail);
    }),
    total: matched.length
  };
}

async function scanStuckBooks(
  env: Env,
  status: 'enriching' | 'imported',
  issue: string,
  detail: string,
  page: number,
  pageSize: number
): Promise<ScanResult> {
  const before = Date.now() - 60 * 60 * 1000;
  const count = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM books b WHERE b.merged_into IS NULL AND b.status = ? AND b.updated_at < ?'
  )
    .bind(status, before)
    .first<{ count: number }>();
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     WHERE b.merged_into IS NULL AND b.status = ? AND b.updated_at < ?
     ORDER BY b.updated_at ASC LIMIT ? OFFSET ?`
  )
    .bind(status, before, pageSize, (page - 1) * pageSize)
    .all<IssueBookRow>();
  return { items: rows.results.map(row => toItem(row, issue, detail)), total: count?.count ?? 0 };
}
/**
 * 问题规则注册表。新增规则时只需在这里加一项，前端标签页会自动出现。
 * scan 返回当前规则命中的书籍，按 page/pageSize 自行分页。
 */
async function scanUncategorized(env: Env, page: number, pageSize: number): Promise<ScanResult> {
  const where =
    "b.merged_into IS NULL AND b.status != 'archived' AND (b.category_id IS NULL OR c.slug = 'weifenlei')";
  const count = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM books b LEFT JOIN categories c ON c.id = b.category_id WHERE ${where}`
  ).first<{ count: number }>();
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at,
       (SELECT COUNT(*) FROM enrichment_runs e WHERE e.book_id = b.id AND e.stage = 'finalize') AS enrich_attempts
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     LEFT JOIN categories c ON c.id = b.category_id
     WHERE ${where}
     ORDER BY b.updated_at DESC LIMIT ? OFFSET ?`
  )
    .bind(pageSize, (page - 1) * pageSize)
    .all<IssueBookRow>();
  return {
    items: rows.results.map(row => {
      const retries = row.enrich_attempts || 0;
      const exhausted = retries >= PERSISTENT_ISSUE_RETRY_LIMIT;
      const detail = exhausted
        ? `已补全 ${retries} 次仍未归类，已停止自动重跑；可单本重跑或手动设置分类`
        : '尚未归类（无分类或标记为未分类）';
      return toItem(row, 'uncategorized', detail, { retryable: !exhausted, retries });
    }),
    total: count?.count ?? 0
  };
}

const RULES: DataIssueRule[] = [
  {
    id: 'baike_cover',
    label: '百科 logo 封面',
    description: '当前封面实际是百度百科站点 logo（cms/static/baike.png）。重跑补全会作废旧封面并重新生成。',
    severity: 'error',
    action: 're-enrich',
    scan: scanBaikeCovers
  },
  {
    id: 'missing_cover',
    label: '没有封面',
    description:
      '当前没有真实封面，或仍在使用旧的占位封面。一键重跑会重新抓取可信源封面，获取后自动替换；封面字段已锁定或已连续重跑 3 次仍无封面的书会跳过自动重跑，可单本手动重试。',
    severity: 'warning',
    action: 're-enrich',
    scan: scanMissingCovers
  },
  {
    id: 'baike_author_mismatch',
    label: '百科作者不符',
    description: '元数据来自百科，但百科词条作者与书籍作者不一致，简介、分类、标签可能已经写错。',
    severity: 'error',
    action: 're-enrich',
    scan: (env, page, pageSize) => scanBaikeAuthors(env, 'baike_author_mismatch', page, pageSize)
  },
  {
    id: 'baike_author_unverified',
    label: '百科作者未校验',
    description: '元数据来自百科，但书籍或词条缺少作者，无法确认是否同一本书，建议重跑补全或人工核对。',
    severity: 'warning',
    action: 're-enrich',
    scan: (env, page, pageSize) => scanBaikeAuthors(env, 'baike_author_unverified', page, pageSize)
  },
  {
    id: 'title_cjk_spaces',
    label: '书名含空格',
    description: '书名中中日韩字符之间有空格，例如「轮 回 乐 园」。重跑补全会规范书名、重新索引并整理存储文件名。',
    severity: 'warning',
    action: 're-enrich',
    scan: scanCjkTitleSpaces
  },
  {
    id: 'title_suspicious',
    label: '书名疑似异常',
    description:
      '书名含拼音缩写、错字混写、括号注记或卷册标记（如「海贼王之mcgs」「全 z 法 s」「六迹之梦魇宫（六迹系列第二部）」），可信源可能搜不到。重跑补全会用规范检索词查找可信源，校验通过后自动更正书名，原书名保留为别名。',
    severity: 'warning',
    action: 're-enrich',
    scan: scanSuspiciousTitles
  },
  {
    id: 'book_stuck_enriching',
    label: '补全卡住',
    description: '书籍停在「整理中」超过 1 小时，通常是对应补全任务已中断。可批量重跑补全。',
    severity: 'warning',
    action: 're-enrich',
    scan: (env, page, pageSize) =>
      scanStuckBooks(env, 'enriching', 'book_stuck_enriching', '补全任务可能已中断', page, pageSize)
  },
  {
    id: 'book_stuck_imported',
    label: '解析卡住',
    description: '书籍停在「已导入」超过 1 小时，通常是解析任务已中断。可批量重跑解析。',
    severity: 'warning',
    action: 're-parse',
    scan: (env, page, pageSize) =>
      scanStuckBooks(env, 'imported', 'book_stuck_imported', '解析任务可能已中断', page, pageSize)
  },
  {
    id: 'uncategorized',
    label: '未分类书籍',
    description:
      '尚未分配到具体分类（无分类或处于「未分类」）的书籍，可筛选或重跑补全；连续补全 3 次仍未归类的书会跳过自动重跑，可单本重试或手动设置分类。',
    severity: 'warning',
    action: 're-enrich',
    scan: scanUncategorized
  }
];

const RERUN_CHUNK_SIZE = 100;
/** 单次一键重跑最多收集这么多本，避免一次请求扫描与入队过多。 */
const MAX_RERUN_BOOKS = 10_000;

async function collectRuleBookIds(
  env: Env,
  rule: DataIssueRule,
  max: number
): Promise<{ ids: string[]; total: number; skipped: number }> {
  // 规则自身负责分页；先用大页一次取回，超过上限时再翻页。
  const pageSize = 5000;
  const ids: string[] = [];
  let total = 0;
  let skipped = 0;
  let scanned = 0;
  let page = 1;

  while (ids.length < max) {
    const result = await rule.scan(env, page, pageSize);
    total = Math.max(total, result.total);
    if (!result.items.length) break;
    scanned += result.items.length;
    for (const item of result.items) {
      if (item.retryable === false) skipped += 1;
      else ids.push(item.bookId);
    }
    if (scanned >= result.total || ids.length >= max) break;
    page += 1;
  }

  return { ids: [...new Set(ids)].slice(0, max), total, skipped };
}

export interface DataIssueRerunResult {
  rule: string;
  action: 're-enrich' | 're-parse';
  total: number;
  queued: number;
  jobs: number;
  remaining: number;
  /** 因多次重跑仍无进展或字段锁定而跳过的数量。 */
  skipped: number;
}

/** 一键重跑当前规则：按分片创建 data_issue_rerun 任务，避免在请求里逐本入队。 */
export async function enqueueDataIssueRerun(env: Env, ruleId?: string): Promise<DataIssueRerunResult> {
  const rule = RULES.find(item => item.id === ruleId) || RULES[0]!;
  const { ids, total, skipped } = await collectRuleBookIds(env, rule, MAX_RERUN_BOOKS);

  let jobs = 0;
  for (let index = 0; index < ids.length; index += RERUN_CHUNK_SIZE) {
    const chunk = ids.slice(index, index + RERUN_CHUNK_SIZE);
    await enqueueJob(env, 'data_issue_rerun', {
      options: { ids: chunk, action: rule.action }
    });
    jobs += 1;
  }

  return {
    rule: rule.id,
    action: rule.action,
    total,
    queued: ids.length,
    jobs,
    remaining: Math.max(0, total - skipped - ids.length),
    skipped
  };
}

export async function scanDataIssues(
  env: Env,
  input: { rule?: string; page: number; pageSize: number }
): Promise<{
  items: DataIssueItem[];
  total: number;
  page: number;
  pageSize: number;
  rule: string;
  rules: DataIssueRuleInfo[];
}> {
  const rule = RULES.find(item => item.id === input.rule) || RULES[0]!;
  const result = await rule.scan(env, input.page, input.pageSize);
  return {
    ...result,
    page: input.page,
    pageSize: input.pageSize,
    rule: rule.id,
    rules: RULES.map(({ id, label, description, severity, action }) => ({ id, label, description, severity, action }))
  };
}
