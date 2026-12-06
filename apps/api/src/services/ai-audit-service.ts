import type { Env } from '../types';
import { uuid } from '../lib/ids';
import { getSettings, settingBool, settingNumber } from '../repositories/settings';
import { getBookRow, type BookRow } from '../repositories/books';
import { enqueueJob } from './jobs';
import { judgeDuplicateWithAi } from '../providers/ai';
import { mergeBooks } from './publish-service';

const MAX_AI_CALLS_PER_BATCH = 30;
/** 单次批量合并最多处理多少条，剩下的继续排队，避免一次任务过长。 */
const MERGE_BATCH_SIZE = 40;

export type AuditGroupId =
  | 'same_title_author'
  | 'same_title'
  | 'same_author_size'
  | 'same_author_similar'
  | 'ai_confirmed';

export interface AuditGroupInfo {
  id: AuditGroupId;
  label: string;
  description: string;
}

const AUDIT_GROUPS: AuditGroupInfo[] = [
  {
    id: 'same_title_author',
    label: '书名与作者一致',
    description: '规则判断书名相同且作者相同，置信度最高，适合直接一键合并。'
  },
  {
    id: 'same_title',
    label: '书名相同',
    description: '书名归一化后相同，但作者缺失或不一致，建议先抽查再批量处理。'
  },
  {
    id: 'same_author_size',
    label: '同作者同体积',
    description: '同一作者且文件体积完全一致，通常是同一本书的不同副本。'
  },
  {
    id: 'same_author_similar',
    label: '同作者书名相近',
    description: '同一作者、体积接近且书名相似，可能是不同版本或轻微改名。'
  },
  {
    id: 'ai_confirmed',
    label: 'AI 确认重复',
    description: '规则拿不准后由 AI 判断为同一部作品，建议抽查后再批量处理。'
  }
];

/** 把一条建议归入可批量处理的分组；AI 判断优先单独成组。 */
export function auditGroupOf(finding: { reason?: string | null; source?: string | null }): AuditGroupId {
  if (finding.source === 'ai') return 'ai_confirmed';
  switch (finding.reason) {
    case '书名与作者相同':
      return 'same_title_author';
    case '同作者且文件体积完全一致':
      return 'same_author_size';
    case '同作者且体积接近、书名相似':
      return 'same_author_similar';
    default:
      return 'same_title';
  }
}

interface AuditBook {
  id: string;
  title: string;
  normalized_title: string;
  author_id: string | null;
  author_name: string | null;
  file_size: number;
  description: string | null;
  raw_filename: string | null;
}

interface AuditRun {
  id: string;
  status: string;
  total: number;
  processed: number;
  findings_count: number;
  cursor: string | null;
  error: string | null;
  use_ai: number;
  created_at: number;
  updated_at: number;
}

interface Candidate {
  a: AuditBook;
  b: AuditBook;
  score: number;
  reason: string;
}

const BOOK_FIELDS = `b.id, b.title, b.normalized_title, b.author_id, a.name AS author_name,
  b.file_size, b.description, b.raw_filename`;

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const setA = new Set([...a]);
  const setB = new Set([...b]);
  let intersection = 0;
  for (const char of setA) if (setB.has(char)) intersection += 1;
  return (2 * intersection) / (setA.size + setB.size);
}

/** 规则候选：同书名、同作者且体积接近（覆盖「体积一样、名字差一个字」的不同版本）。 */
async function buildCandidates(env: Env, batchRows: AuditBook[]): Promise<Candidate[]> {
  const titles = [...new Set(batchRows.map(row => row.normalized_title).filter(Boolean))];
  const authorIds = [...new Set(batchRows.map(row => row.author_id).filter((id): id is string => Boolean(id)))];

  const [sameTitleRows, sameAuthorRows] = await Promise.all([
    titles.length
      ? env.DB.prepare(
          `SELECT ${BOOK_FIELDS} FROM books b LEFT JOIN authors a ON a.id = b.author_id
           WHERE b.normalized_title IN (${titles.map(() => '?').join(', ')})
             AND b.merged_into IS NULL AND b.status != 'archived'
           LIMIT 2000`
        )
          .bind(...titles)
          .all<AuditBook>()
      : Promise.resolve({ results: [] as AuditBook[] }),
    authorIds.length
      ? env.DB.prepare(
          `SELECT ${BOOK_FIELDS} FROM books b LEFT JOIN authors a ON a.id = b.author_id
           WHERE b.author_id IN (${authorIds.map(() => '?').join(', ')})
             AND b.merged_into IS NULL AND b.status != 'archived'
           LIMIT 2000`
        )
          .bind(...authorIds)
          .all<AuditBook>()
      : Promise.resolve({ results: [] as AuditBook[] })
  ]);

  const byTitle = new Map<string, AuditBook[]>();
  for (const row of sameTitleRows.results) {
    const list = byTitle.get(row.normalized_title);
    if (list) list.push(row);
    else byTitle.set(row.normalized_title, [row]);
  }
  const byAuthor = new Map<string, AuditBook[]>();
  for (const row of sameAuthorRows.results) {
    if (!row.author_id) continue;
    const list = byAuthor.get(row.author_id);
    if (list) list.push(row);
    else byAuthor.set(row.author_id, [row]);
  }

  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  const push = (a: AuditBook, b: AuditBook, score: number, reason: string) => {
    if (a.id === b.id) return;
    const [left, right] = a.id < b.id ? [a, b] : [b, a];
    const key = `${left.id}|${right.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ a: left, b: right, score: Math.min(0.98, score), reason });
  };

  for (const a of batchRows) {
    for (const b of byTitle.get(a.normalized_title) || []) {
      if (b.id <= a.id) continue;
      const sameAuthor = a.author_id && a.author_id === b.author_id;
      const hasNoAuthor = !a.author_id || !b.author_id;
      let score = sameAuthor ? 0.95 : hasNoAuthor ? 0.82 : 0.76;
      if (a.file_size === b.file_size) score += 0.05;
      push(a, b, score, sameAuthor ? '书名与作者相同' : '书名相同');
    }
  }

  for (const a of batchRows) {
    if (!a.author_id) continue;
    for (const b of byAuthor.get(a.author_id) || []) {
      if (b.id <= a.id) continue;
      if (b.normalized_title === a.normalized_title) continue;
      const diff = Math.abs(a.file_size - b.file_size);
      if (diff === 0) {
        push(a, b, 0.86, '同作者且文件体积完全一致');
      } else if (diff <= 1024 && diceSimilarity(a.normalized_title, b.normalized_title) >= 0.4) {
        push(a, b, 0.8, '同作者且体积接近、书名相似');
      }
    }
  }

  return candidates.filter(item => item.score >= 0.75).slice(0, 300);
}

function brief(book: AuditBook) {
  return {
    title: book.title,
    author: book.author_name || '',
    description: book.description || '',
    rawFilename: book.raw_filename,
    fileSizeKb: Math.round(book.file_size / 1024)
  };
}

export async function createAuditRun(env: Env): Promise<string> {
  const settings = await getSettings(env.DB, true);
  const useAi = settingBool(settings, 'ai_audit_use_ai', true) && (settings.ai_provider || 'hybrid') !== 'off';
  const total = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM books WHERE merged_into IS NULL AND status != 'archived'"
  ).first<{ count: number }>();

  const id = uuid();
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO ai_audit_runs (id, status, total, processed, findings_count, cursor, error, use_ai, created_at, updated_at)
     VALUES (?, 'running', ?, 0, 0, '', NULL, ?, ?, ?)`
  )
    .bind(id, total?.count ?? 0, useAi ? 1 : 0, now, now)
    .run();
  await enqueueJob(env, 'ai_audit', { options: { runId: id } });
  return id;
}

export async function processAuditJob(env: Env, runId: string, cursor: string): Promise<void> {
  const run = await env.DB.prepare('SELECT * FROM ai_audit_runs WHERE id = ?').bind(runId).first<AuditRun>();
  if (!run || run.status !== 'running') return;
  // 忽略重复续跑消息
  if ((run.cursor || '') !== cursor) return;

  const settings = await getSettings(env.DB);
  const batchSize = Math.max(
    1,
    Math.min(500, Math.round(settingNumber(settings, 'ai_audit_batch_size', 100)))
  );

  try {
    const rows = await env.DB.prepare(
      `SELECT ${BOOK_FIELDS} FROM books b LEFT JOIN authors a ON a.id = b.author_id
       WHERE b.id > ? AND b.merged_into IS NULL AND b.status != 'archived'
       ORDER BY b.id ASC LIMIT ?`
    )
      .bind(cursor, batchSize)
      .all<AuditBook>();

    if (!rows.results.length) {
      await env.DB.prepare(
        "UPDATE ai_audit_runs SET status = 'completed', cursor = ?, updated_at = ? WHERE id = ?"
      )
        .bind(cursor, Date.now(), runId)
        .run();
      return;
    }

    const candidates = await buildCandidates(env, rows.results);
    const useAi = run.use_ai === 1;
    let aiCalls = 0;
    let inserted = 0;

    for (const candidate of candidates) {
      // 同一对书只保留一条建议：已合并/已忽略的不再重复提示
      const exists = await env.DB.prepare(
        'SELECT 1 AS hit FROM ai_audit_findings WHERE book_id = ? AND related_id = ? LIMIT 1'
      )
        .bind(candidate.a.id, candidate.b.id)
        .first<{ hit: number }>();
      if (exists) continue;

      let score = candidate.score;
      let reason = candidate.reason;
      let source = 'rule';
      if (useAi && score < 0.95 && aiCalls < MAX_AI_CALLS_PER_BATCH) {
        aiCalls += 1;
        const judged = await judgeDuplicateWithAi(env, brief(candidate.a), brief(candidate.b));
        if (judged) {
          source = 'ai';
          if (judged.reason) reason = judged.reason;
          if (!judged.sameBook) continue;
          score = Math.max(score, judged.confidence);
        }
      }
      const result = await env.DB.prepare(
        `INSERT OR IGNORE INTO ai_audit_findings (id, run_id, kind, book_id, related_id, score, reason, source, status, created_at)
         VALUES (?, ?, 'duplicate', ?, ?, ?, ?, ?, 'open', ?)`
      )
        .bind(uuid(), runId, candidate.a.id, candidate.b.id, score, reason, source, Date.now())
        .run();
      if (result.meta.changes) inserted += 1;
    }

    const lastId = rows.results[rows.results.length - 1]!.id;
    const done = rows.results.length < batchSize;
    await env.DB.prepare(
      `UPDATE ai_audit_runs SET processed = processed + ?, findings_count = findings_count + ?, cursor = ?, status = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(rows.results.length, inserted, lastId, done ? 'completed' : 'running', Date.now(), runId)
      .run();

    if (!done) await enqueueJob(env, 'ai_audit', { options: { runId, cursor: lastId } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    await env.DB.prepare("UPDATE ai_audit_runs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
      .bind(message.slice(0, 500), Date.now(), runId)
      .run();
    throw error;
  }
}

export interface AuditRunSummary {
  id: string;
  status: string;
  total: number;
  processed: number;
  findingsCount: number;
  error: string | null;
  useAi: boolean;
  createdAt: number;
}

export async function listAuditRuns(env: Env, limit = 10): Promise<AuditRunSummary[]> {
  const rows = await env.DB.prepare('SELECT * FROM ai_audit_runs ORDER BY created_at DESC LIMIT ?')
    .bind(limit)
    .all<AuditRun>();
  return rows.results.map(row => ({
    id: row.id,
    status: row.status,
    total: row.total,
    processed: row.processed,
    findingsCount: row.findings_count,
    error: row.error,
    useAi: row.use_ai === 1,
    createdAt: row.created_at
  }));
}

export interface AuditFindingItem {
  id: string;
  kind: string;
  group: AuditGroupId;
  bookId: string;
  bookTitle: string;
  bookAuthor: string | null;
  bookSize: number;
  relatedId: string | null;
  relatedTitle: string | null;
  relatedAuthor: string | null;
  relatedSize: number | null;
  score: number;
  reason: string | null;
  source: string;
  status: string;
  createdAt: number;
}

export async function listAuditFindings(
  env: Env,
  input: { page: number; pageSize: number; status?: string; group?: string }
): Promise<{ items: AuditFindingItem[]; total: number }> {
  const clauses: string[] = [];
  const bindings: Array<string | number> = [];
  if (input.status) {
    clauses.push('f.status = ?');
    bindings.push(input.status);
  }
  if (input.group && isAuditGroup(input.group)) {
    const filter = groupSql(input.group);
    clauses.push(filter.where);
    bindings.push(...filter.bindings);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const count = await env.DB.prepare(`SELECT COUNT(*) AS count FROM ai_audit_findings f ${where}`)
    .bind(...bindings)
    .first<{ count: number }>();
  const rows = await env.DB.prepare(
    `SELECT f.*, b.title AS book_title, b.file_size AS book_size, ba.name AS book_author,
       r.title AS related_title, r.file_size AS related_size, ra.name AS related_author
     FROM ai_audit_findings f
     JOIN books b ON b.id = f.book_id
     LEFT JOIN authors ba ON ba.id = b.author_id
     LEFT JOIN books r ON r.id = f.related_id
     LEFT JOIN authors ra ON ra.id = r.author_id
     ${where}
     ORDER BY f.score DESC, f.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings, input.pageSize, (input.page - 1) * input.pageSize)
    .all<Record<string, unknown>>();

  return {
    items: rows.results.map(row => ({
      id: String(row.id),
      kind: String(row.kind),
      group: auditGroupOf({ reason: row.reason as string | null, source: row.source as string | null }),
      bookId: String(row.book_id),
      bookTitle: String(row.book_title ?? ''),
      bookAuthor: (row.book_author as string | null) ?? null,
      bookSize: Number(row.book_size ?? 0),
      relatedId: row.related_id ? String(row.related_id) : null,
      relatedTitle: (row.related_title as string | null) ?? null,
      relatedAuthor: (row.related_author as string | null) ?? null,
      relatedSize: row.related_size === null || row.related_size === undefined ? null : Number(row.related_size),
      score: Number(row.score ?? 0),
      reason: (row.reason as string | null) ?? null,
      source: String(row.source ?? 'rule'),
      status: String(row.status ?? 'open'),
      createdAt: Number(row.created_at ?? 0)
    })),
    total: count?.count ?? 0
  };
}

/** 执行合并：keepId 为保留的书，另一本归档并合并过去。 */
export async function mergeAuditFinding(
  env: Env,
  findingId: string,
  keepId: string,
  actorId?: string
): Promise<{ merged: boolean }> {
  const finding = await env.DB.prepare('SELECT * FROM ai_audit_findings WHERE id = ?')
    .bind(findingId)
    .first<{ id: string; book_id: string; related_id: string | null; status: string }>();
  if (!finding) throw new Error('发现记录不存在');
  if (finding.status !== 'open') throw new Error('该建议已处理');
  const related = finding.related_id;
  if (!related) throw new Error('该建议没有可合并的对象');
  if (keepId !== finding.book_id && keepId !== related) throw new Error('保留对象不在这条建议中');
  const sourceId = keepId === finding.book_id ? related : finding.book_id;

  await mergeBooks(env, sourceId, keepId, actorId);
  await env.DB.prepare(
    "UPDATE ai_audit_findings SET status = 'merged', reason = COALESCE(reason, '') WHERE id = ?"
  )
    .bind(findingId)
    .run();
  return { merged: true };
}

export async function ignoreAuditFinding(env: Env, findingId: string): Promise<void> {
  await env.DB.prepare("UPDATE ai_audit_findings SET status = 'ignored' WHERE id = ?").bind(findingId).run();
}

async function groupCounts(env: Env): Promise<Map<AuditGroupId, number>> {
  const rows = await env.DB.prepare(
    "SELECT reason, source, COUNT(*) AS count FROM ai_audit_findings WHERE status = 'open' GROUP BY reason, source"
  ).all<{ reason: string | null; source: string | null; count: number }>();
  const counts = new Map<AuditGroupId, number>();
  for (const row of rows.results) {
    const group = auditGroupOf(row);
    counts.set(group, (counts.get(group) || 0) + row.count);
  }
  return counts;
}

export async function listAuditGroups(
  env: Env
): Promise<Array<AuditGroupInfo & { count: number }>> {
  const counts = await groupCounts(env);
  return AUDIT_GROUPS.map(group => ({ ...group, count: counts.get(group.id) || 0 }));
}

export function isAuditGroup(value: string): value is AuditGroupId {
  return AUDIT_GROUPS.some(group => group.id === value);
}

const STATUS_RANK: Record<string, number> = {
  published: 6,
  hidden: 5,
  pending_review: 4,
  enriching: 3,
  parsed: 2,
  imported: 1,
  failed: 0,
  parsing: 0,
  archived: -1
};

/** 一键合并时保留信息更完整的一本：状态更靠后、章节/字数/文件体积更大，最后保留更早创建的书。 */
function pickKeepId(a: BookRow, b: BookRow): string {
  const score = (book: BookRow) => [
    STATUS_RANK[book.status] ?? 0,
    book.chapter_count,
    book.word_count,
    book.file_size
  ];
  const left = score(a);
  const right = score(b);
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;
    if (leftValue !== rightValue) return leftValue > rightValue ? a.id : b.id;
  }
  return a.created_at <= b.created_at ? a.id : b.id;
}

export async function enqueueAuditGroupMerge(env: Env, group: AuditGroupId): Promise<void> {
  await enqueueJob(env, 'ai_audit_merge', { options: { group } });
}

function groupSql(group: AuditGroupId): { where: string; bindings: string[] } {
  switch (group) {
    case 'same_title_author':
      return { where: "f.source != 'ai' AND f.reason = ?", bindings: ['书名与作者相同'] };
    case 'same_author_size':
      return { where: "f.source != 'ai' AND f.reason = ?", bindings: ['同作者且文件体积完全一致'] };
    case 'same_author_similar':
      return { where: "f.source != 'ai' AND f.reason = ?", bindings: ['同作者且体积接近、书名相似'] };
    case 'ai_confirmed':
      return { where: "f.source = 'ai'", bindings: [] };
    case 'same_title':
    default:
      return {
        where: "f.source != 'ai' AND (f.reason IS NULL OR f.reason NOT IN (?, ?, ?))",
        bindings: ['书名与作者相同', '同作者且文件体积完全一致', '同作者且体积接近、书名相似']
      };
  }
}

/**
 * 按分组批量合并：每次最多处理 MERGE_BATCH_SIZE 条，处理完仍有剩余则继续排队，
 * 避免单次任务过长被平台中断。
 */
export async function processAuditGroupMerge(
  env: Env,
  group: AuditGroupId
): Promise<{ merged: number; skipped: number }> {
  const filter = groupSql(group);
  const rows = await env.DB.prepare(
    `SELECT f.id, f.book_id, f.related_id, f.reason, f.source
     FROM ai_audit_findings f
     WHERE f.status = 'open' AND ${filter.where}
     ORDER BY f.score DESC, f.created_at ASC
     LIMIT ?`
  )
    .bind(...filter.bindings, MERGE_BATCH_SIZE)
    .all<{ id: string; book_id: string; related_id: string | null; reason: string | null; source: string | null }>();

  const targets = rows.results;

  let merged = 0;
  let skipped = 0;
  for (const row of targets) {
    if (!row.related_id) {
      await env.DB.prepare("UPDATE ai_audit_findings SET status = 'ignored' WHERE id = ? AND status = 'open'")
        .bind(row.id)
        .run();
      skipped += 1;
      continue;
    }
    try {
      const [book, related] = await Promise.all([
        getBookRow(env.DB, row.book_id),
        getBookRow(env.DB, row.related_id)
      ]);
      // 已被其他地方合并或归档的书不再重复合并，把建议标记为已处理
      if (!book || !related || book.merged_into || related.merged_into || book.status === 'archived' || related.status === 'archived') {
        await env.DB.prepare("UPDATE ai_audit_findings SET status = 'ignored' WHERE id = ? AND status = 'open'")
          .bind(row.id)
          .run();
        skipped += 1;
        continue;
      }
      await mergeAuditFinding(env, row.id, pickKeepId(book, related));
      merged += 1;
    } catch (error) {
      console.warn('[inkseek] audit batch merge failed', {
        findingId: row.id,
        group,
        error: error instanceof Error ? error.message : String(error)
      });
      skipped += 1;
    }
  }

  const counts = await groupCounts(env);
  if ((counts.get(group) || 0) > 0 && merged > 0) {
    await enqueueAuditGroupMerge(env, group);
  }
  return { merged, skipped };
}
