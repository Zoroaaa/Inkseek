import type { Env } from '../types';
import { uuid } from '../lib/ids';
import { getSettings, settingBool, settingNumber } from '../repositories/settings';
import { enqueueJob } from './jobs';
import { judgeDuplicateWithAi } from '../providers/ai';
import { mergeBooks } from './publish-service';

const MAX_AI_CALLS_PER_BATCH = 30;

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
  input: { page: number; pageSize: number; status?: string }
): Promise<{ items: AuditFindingItem[]; total: number }> {
  const where = input.status ? 'WHERE f.status = ?' : '';
  const bindings: Array<string | number> = input.status ? [input.status] : [];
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
