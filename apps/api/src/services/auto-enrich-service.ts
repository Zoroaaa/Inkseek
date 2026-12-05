import type { Env } from '../types';
import { getSettings, settingBool, settingNumber, updateSettings } from '../repositories/settings';
import { parseProviderSetting } from '../providers/metadata';
import { enqueueEnrich } from './jobs';

const DEDUPE_WINDOW_MS = 6 * 60 * 60 * 1000;

/**
 * 定时补全：大批量导入时可以先关闭实时抓取，入库后再由 cron 按间隔分批补元数据。
 * 只挑「已解析出章节、但从未抓过元数据」的书，避免反复重跑。
 */
export async function runAutoEnrich(env: Env, force = false): Promise<{ scheduled: number }> {
  const settings = await getSettings(env.DB, true);
  if (!settingBool(settings, 'auto_enrich_enabled', false) && !force) return { scheduled: 0 };
  // 没有启用任何抓取源时调度没有意义
  if (!parseProviderSetting(settings.metadata_providers).length) return { scheduled: 0 };

  const interval = Math.max(
    15,
    Math.min(1440, Math.round(settingNumber(settings, 'auto_enrich_interval_minutes', 30)))
  );
  const now = Date.now();
  const last = Number(settings.auto_enrich_last_run || 0);
  if (!force && Number.isFinite(last) && last > 0 && now - last < interval * 60_000) return { scheduled: 0 };

  const batch = Math.max(1, Math.min(200, Math.round(settingNumber(settings, 'auto_enrich_batch_size', 50))));

  // 先占位，避免多个 cron 实例同时调度
  await updateSettings(env.DB, { auto_enrich_last_run: String(now) });

  const rows = await env.DB.prepare(
    `SELECT b.id FROM books b
     WHERE b.merged_into IS NULL
       AND b.status IN ('parsed','pending_review','published','hidden')
       AND b.chapter_count > 0
       AND NOT EXISTS (SELECT 1 FROM enrichment_runs e WHERE e.book_id = b.id AND e.stage = 'metadata')
       AND (b.enrich_requested_at IS NULL OR b.enrich_requested_at < ?)
     ORDER BY b.created_at ASC
     LIMIT ?`
  )
    .bind(now - DEDUPE_WINDOW_MS, batch)
    .all<{ id: string }>();

  const ids = rows.results.map(row => row.id);
  if (!ids.length) return { scheduled: 0 };

  for (const id of ids) {
    await enqueueEnrich(env, id, { fromSchedule: true });
  }
  for (let index = 0; index < ids.length; index += 200) {
    const slice = ids.slice(index, index + 200);
    const placeholders = slice.map(() => '?').join(', ');
    await env.DB.prepare(
      `UPDATE books SET enrich_requested_at = ?, updated_at = ? WHERE id IN (${placeholders})`
    )
      .bind(now, now, ...slice)
      .run();
  }
  return { scheduled: ids.length };
}

export async function autoEnrichStatus(env: Env): Promise<{
  enabled: boolean;
  intervalMinutes: number;
  batchSize: number;
  lastRun: number;
  pending: number;
  providersEnabled: boolean;
}> {
  const settings = await getSettings(env.DB, true);
  const pending = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM books b
     WHERE b.merged_into IS NULL
       AND b.status IN ('parsed','pending_review','published','hidden')
       AND b.chapter_count > 0
       AND NOT EXISTS (SELECT 1 FROM enrichment_runs e WHERE e.book_id = b.id AND e.stage = 'metadata')`
  ).first<{ count: number }>();
  return {
    enabled: settingBool(settings, 'auto_enrich_enabled', false),
    intervalMinutes: Math.round(settingNumber(settings, 'auto_enrich_interval_minutes', 30)),
    batchSize: Math.round(settingNumber(settings, 'auto_enrich_batch_size', 50)),
    lastRun: Number(settings.auto_enrich_last_run || 0),
    pending: pending?.count ?? 0,
    providersEnabled: parseProviderSetting(settings.metadata_providers).length > 0
  };
}
