import type { DashboardPayload, ImportSummary, JobSummary } from '@inkseek/shared';
import type { Env } from '../types';
import { getBookTotals, getStatusCounts, listReviewBooks, rowToSummary } from '../repositories/books';
import { listRecentImports } from '../repositories/imports';
import { listFailedJobs } from '../repositories/jobs';

export async function dashboardPayload(env: Env): Promise<DashboardPayload> {
  const [counts, totals, recentImports, review, failedJobs, storage] = await Promise.all([
    getStatusCounts(env.DB),
    getBookTotals(env.DB),
    listRecentImports(env.DB, 8),
    listReviewBooks(env.DB, 6),
    listFailedJobs(env.DB, 6),
    env.DB.prepare(
      `SELECT
        (SELECT COALESCE(SUM(file_size), 0) FROM books) AS originals_bytes,
        (SELECT COUNT(*) FROM cover_candidates WHERE cover_key IS NOT NULL) AS cover_count`
    ).first<{ originals_bytes: number; cover_count: number }>()
  ]);

  return {
    counts,
    totals: {
      books: totals.books,
      authors: totals.authors,
      chapters: totals.chapters,
      words: totals.words,
      imports: counts.imported || 0
    },
    recentImports: recentImports.map<ImportSummary>(item => ({
      id: item.id,
      bookId: item.book_id,
      filename: item.filename,
      sourceType: item.source_type,
      status: item.status,
      error: item.error,
      createdAt: item.created_at
    })),
    pendingReview: review.map(rowToSummary),
    failedJobs: failedJobs.map<JobSummary>(job => ({
      id: job.id,
      type: job.type,
      status: job.status,
      attempts: job.attempts,
      lastError: job.last_error,
      createdAt: job.created_at,
      finishedAt: job.finished_at
    })),
    storage: {
      originalsBytes: storage?.originals_bytes || 0,
      coversBytes: (storage?.cover_count || 0) * 120_000
    }
  };
}
