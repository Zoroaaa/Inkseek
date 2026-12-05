import { uuid } from '../lib/ids';
import { updateBookCover } from './books';

export interface CoverCandidateRow {
  id: string;
  book_id: string;
  source: string;
  source_url: string | null;
  cover_key: string | null;
  width: number | null;
  height: number | null;
  score: number;
  selected: number;
  created_at: number;
}

export async function createCoverCandidate(
  db: D1Database,
  input: {
    bookId: string;
    source: string;
    sourceUrl?: string | null;
    coverKey?: string | null;
    width?: number | null;
    height?: number | null;
    score?: number;
  }
): Promise<string> {
  if (input.coverKey) {
    const existing = await db
      .prepare('SELECT id FROM cover_candidates WHERE book_id = ? AND cover_key = ? LIMIT 1')
      .bind(input.bookId, input.coverKey)
      .first<{ id: string }>();
    if (existing) return existing.id;
  }
  const id = uuid();
  await db
    .prepare(
      'INSERT INTO cover_candidates (id, book_id, source, source_url, cover_key, width, height, score, selected, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)'
    )
    .bind(
      id,
      input.bookId,
      input.source,
      input.sourceUrl || null,
      input.coverKey || null,
      input.width ?? null,
      input.height ?? null,
      input.score ?? 0,
      Date.now()
    )
    .run();
  return id;
}

export async function listCoverCandidates(db: D1Database, bookId: string): Promise<CoverCandidateRow[]> {
  const rows = await db
    .prepare('SELECT * FROM cover_candidates WHERE book_id = ? AND cover_key IS NOT NULL ORDER BY score DESC, created_at DESC')
    .bind(bookId)
    .all<CoverCandidateRow>();
  return rows.results;
}

/** 百度百科的站点 logo 地址；只有命中这个地址的封面才是无效封面。 */
export function isBaikeLogoUrl(url: string | null | undefined): boolean {
  return Boolean(url && /cms\/static\/baike\.png/i.test(url));
}

/** 当前选中的封面是否就是百度百科 logo。 */
export async function isBaikeLogoCover(
  db: D1Database,
  bookId: string,
  coverKey: string | null | undefined
): Promise<boolean> {
  if (!coverKey) return false;
  const row = await db
    .prepare('SELECT source_url FROM cover_candidates WHERE book_id = ? AND cover_key = ? LIMIT 1')
    .bind(bookId, coverKey)
    .first<{ source_url: string | null }>();
  return isBaikeLogoUrl(row?.source_url);
}

export async function getCoverCandidate(db: D1Database, id: string): Promise<CoverCandidateRow | null> {
  return db.prepare('SELECT * FROM cover_candidates WHERE id = ?').bind(id).first<CoverCandidateRow>();
}

export async function selectCoverCandidate(
  db: D1Database,
  bookId: string,
  candidateId: string
): Promise<CoverCandidateRow | null> {
  const candidate = await getCoverCandidate(db, candidateId);
  if (!candidate || candidate.book_id !== bookId || !candidate.cover_key) return null;
  await db.batch([
    db.prepare('UPDATE cover_candidates SET selected = 0 WHERE book_id = ?').bind(bookId),
    db.prepare('UPDATE cover_candidates SET selected = 1 WHERE id = ?').bind(candidateId),
    db
      .prepare('UPDATE books SET cover_key = ?, cover_source = ?, updated_at = ? WHERE id = ?')
      .bind(candidate.cover_key, candidate.source, Date.now(), bookId)
  ]);
  return candidate;
}

export async function selectCoverByKey(
  db: D1Database,
  bookId: string,
  coverKey: string,
  source: string
): Promise<void> {
  await updateBookCover(db, bookId, coverKey, source);
}
