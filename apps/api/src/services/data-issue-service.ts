import { safeJsonParse } from '@inkseek/shared';
import type { Env } from '../types';
import { coverUrl } from '../repositories/books';
import { authorSimilarity } from '../providers/metadata/types';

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
}

/** 前端只需要规则元信息；scan 仅在服务端使用。 */
export interface DataIssueRuleInfo {
  id: string;
  label: string;
  description: string;
  severity: DataIssueSeverity;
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
  baike_result?: string | null;
}

/** 作者类规则需要解析 enrichment_runs 的 JSON，一次最多扫描这么多本。 */
const AUTHOR_SCAN_LIMIT = 5000;

function toItem(row: IssueBookRow, issue: string, detail: string): DataIssueItem {
  return {
    bookId: row.id,
    title: row.title,
    authorName: row.author_name,
    coverUrl: coverUrl(row.cover_key),
    status: row.status,
    issue,
    detail,
    updatedAt: row.updated_at
  };
}

async function scanBaikeCovers(env: Env, page: number, pageSize: number): Promise<ScanResult> {
  const where = "cover_source = 'baike' AND merged_into IS NULL";
  const count = await env.DB.prepare(`SELECT COUNT(*) AS count FROM books WHERE ${where}`).first<{ count: number }>();
  const rows = await env.DB.prepare(
    `SELECT b.id, b.title, a.name AS author_name, b.cover_key, b.status, b.updated_at
     FROM books b
     LEFT JOIN authors a ON a.id = b.author_id
     WHERE b.cover_source = 'baike' AND b.merged_into IS NULL
     ORDER BY b.updated_at DESC LIMIT ? OFFSET ?`
  )
    .bind(pageSize, (page - 1) * pageSize)
    .all<IssueBookRow>();
  return {
    items: rows.results.map(row => toItem(row, 'baike_cover', '当前封面来自百度百科 logo')),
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

/**
 * 问题规则注册表。新增规则时只需在这里加一项，前端标签页会自动出现。
 * scan 返回当前规则命中的书籍，按 page/pageSize 自行分页。
 */
const RULES: DataIssueRule[] = [
  {
    id: 'baike_cover',
    label: '百科 logo 封面',
    description: '百度百科 og:image 固定是站点 logo，被误存成书籍封面。重跑补全会作废旧封面并重新生成。',
    severity: 'error',
    scan: scanBaikeCovers
  },
  {
    id: 'baike_author_mismatch',
    label: '百科作者不符',
    description: '元数据来自百科，但百科词条作者与书籍作者不一致，简介、分类、标签可能已经写错。',
    severity: 'error',
    scan: (env, page, pageSize) => scanBaikeAuthors(env, 'baike_author_mismatch', page, pageSize)
  },
  {
    id: 'baike_author_unverified',
    label: '百科作者未校验',
    description: '元数据来自百科，但书籍或词条缺少作者，无法确认是否同一本书，建议重跑补全或人工核对。',
    severity: 'warning',
    scan: (env, page, pageSize) => scanBaikeAuthors(env, 'baike_author_unverified', page, pageSize)
  }
];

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
    rules: RULES.map(({ id, label, description, severity }) => ({ id, label, description, severity }))
  };
}
