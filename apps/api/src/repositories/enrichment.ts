import { uuid } from '../lib/ids';
import { safeJsonParse } from '@inkseek/shared';

export interface EnrichmentRow {
  id: string;
  book_id: string;
  stage: string;
  provider: string | null;
  model: string | null;
  input_hash: string | null;
  result: string;
  confidence: number | null;
  tokens_in: number | null;
  tokens_out: number | null;
  status: string;
  error: string | null;
  created_at: number;
}

export async function recordEnrichment(
  db: D1Database,
  input: {
    bookId: string;
    stage: string;
    provider?: string | null;
    model?: string | null;
    inputHash?: string | null;
    result?: Record<string, unknown>;
    confidence?: number | null;
    tokensIn?: number | null;
    tokensOut?: number | null;
    status?: string;
    error?: string | null;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO enrichment_runs (id, book_id, stage, provider, model, input_hash, result, confidence, tokens_in, tokens_out, status, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      uuid(),
      input.bookId,
      input.stage,
      input.provider || null,
      input.model || null,
      input.inputHash || null,
      JSON.stringify(input.result || {}),
      input.confidence ?? null,
      input.tokensIn ?? null,
      input.tokensOut ?? null,
      input.status || 'ok',
      input.error || null,
      Date.now()
    )
    .run();
}

export async function listEnrichment(db: D1Database, bookId: string, limit = 30): Promise<EnrichmentRow[]> {
  const rows = await db
    .prepare('SELECT * FROM enrichment_runs WHERE book_id = ? ORDER BY created_at DESC LIMIT ?')
    .bind(bookId, limit)
    .all<EnrichmentRow>();
  return rows.results;
}

export function enrichmentResult(row: EnrichmentRow): Record<string, unknown> {
  return safeJsonParse<Record<string, unknown>>(row.result, {});
}
