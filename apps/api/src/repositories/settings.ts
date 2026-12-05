import { parseWritingStyles } from '@inkseek/shared';

export interface SettingsMap {
  [key: string]: string;
}

let cache: { at: number; map: SettingsMap } | null = null;
const TTL_MS = 15_000;

export async function getSettings(db: D1Database, force = false): Promise<SettingsMap> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.map;
  const rows = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const map: SettingsMap = {};
  for (const row of rows.results) map[row.key] = row.value;
  cache = { at: Date.now(), map };
  return map;
}

export function settingBool(map: SettingsMap, key: string, fallback = false): boolean {
  const value = map[key];
  if (value === undefined) return fallback;
  return value === 'true' || value === '1';
}

export function settingNumber(map: SettingsMap, key: string, fallback: number): number {
  const value = Number(map[key]);
  return Number.isFinite(value) ? value : fallback;
}

export async function updateSettings(db: D1Database, patch: Record<string, string>): Promise<void> {
  const timestamp = Date.now();
  const statements = Object.entries(patch).map(([key, value]) =>
    db
      .prepare(
        'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      )
      .bind(key, value, timestamp)
  );
  if (statements.length) await db.batch(statements);
  cache = null;
}

export async function getPublicSettings(db: D1Database): Promise<{
  siteName: string;
  siteDescription: string;
  downloadEnabled: boolean;
  announcement: string;
  writingStyles: string[];
}> {
  const map = await getSettings(db);
  return {
    siteName: map.site_name || '墨寻 Inkseek',
    siteDescription: map.site_description || '在字里行间，寻一本好书。',
    downloadEnabled: settingBool(map, 'download_enabled', false),
    announcement: map.announcement || '',
    writingStyles: parseWritingStyles(map.writing_styles)
  };
}

export function invalidateSettingsCache(): void {
  cache = null;
}
