import type { BookDetail, BookSummary, CoverCandidate, EnrichmentSummary } from '@inkseek/shared';
import type { Env } from '../types';
import type { BookRow } from '../repositories/books';
import { coverUrl, rowLocks, rowMeta, rowToSummary } from '../repositories/books';
import { listCoverCandidates } from '../repositories/covers';
import { listEnrichment } from '../repositories/enrichment';
import { readManifest } from '../pipelines/derived';
import { getPublicSettings } from '../repositories/settings';

export async function toBookDetail(
  env: Env,
  row: BookRow,
  options: { admin: boolean }
): Promise<BookDetail> {
  const summary = rowToSummary(row);
  const manifest = await readManifest(env, row.id);
  const publicSettings = await getPublicSettings(env.DB);

  const detail: BookDetail = {
    ...summary,
    fileFormat: row.file_format,
    fileSize: row.file_size,
    rawFilename: options.admin ? row.raw_filename : null,
    sourceType: options.admin ? row.source_type : null,
    sourcePath: options.admin ? row.source_path : null,
    storedFilename: options.admin ? row.file_key?.split('/').pop() || null : undefined,
    metadata: rowMeta(row),
    downloadEnabled: options.admin ? true : publicSettings.downloadEnabled,
    chapters: manifest
      ? manifest.chapters.map(chapter => ({ index: chapter.index, title: chapter.title, chars: chapter.chars }))
      : []
  };

  if (options.admin) {
    const [candidates, runs] = await Promise.all([
      listCoverCandidates(env.DB, row.id),
      listEnrichment(env.DB, row.id)
    ]);
    detail.coverCandidates = candidates.map<CoverCandidate>(candidate => ({
      id: candidate.id,
      source: candidate.source,
      sourceUrl: candidate.source_url,
      coverUrl: coverUrl(candidate.cover_key),
      score: candidate.score,
      selected: candidate.selected === 1 || candidate.cover_key === row.cover_key,
      createdAt: candidate.created_at
    }));
    detail.enrichment = runs.map<EnrichmentSummary>(run => ({
      id: run.id,
      stage: run.stage,
      provider: run.provider,
      model: run.model,
      confidence: run.confidence,
      status: run.status,
      error: run.error,
      createdAt: run.created_at
    }));
    detail.metadata = { ...detail.metadata, fieldLocks: rowLocks(row) };
  }

  return detail;
}

export async function listSummaryWithManifest(
  env: Env,
  row: BookRow
): Promise<BookSummary> {
  return rowToSummary(row);
}
