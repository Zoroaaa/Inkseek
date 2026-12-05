import { uuid } from '../lib/ids';

export interface StorageSourceRow {
  id: string;
  name: string;
  type: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  access_key: string;
  secret_key: string;
  force_path_style: number;
  enabled: number;
  scan_cursor: string | null;
  last_scan_at: number | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export async function listStorageSources(db: D1Database): Promise<StorageSourceRow[]> {
  const rows = await db.prepare('SELECT * FROM storage_sources ORDER BY created_at ASC').all<StorageSourceRow>();
  return rows.results;
}

export async function getStorageSource(db: D1Database, id: string): Promise<StorageSourceRow | null> {
  return db.prepare('SELECT * FROM storage_sources WHERE id = ?').bind(id).first<StorageSourceRow>();
}

export async function createStorageSource(
  db: D1Database,
  input: {
    name: string;
    type: string;
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    accessKeyEnc: string;
    secretKeyEnc: string;
    forcePathStyle: boolean;
    enabled: boolean;
  }
): Promise<string> {
  const id = uuid();
  const timestamp = Date.now();
  await db
    .prepare(
      `INSERT INTO storage_sources
       (id, name, type, endpoint, region, bucket, prefix, access_key, secret_key, force_path_style, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      input.name,
      input.type,
      input.endpoint,
      input.region,
      input.bucket,
      input.prefix,
      input.accessKeyEnc,
      input.secretKeyEnc,
      input.forcePathStyle ? 1 : 0,
      input.enabled ? 1 : 0,
      timestamp,
      timestamp
    )
    .run();
  return id;
}

export async function updateStorageSource(
  db: D1Database,
  id: string,
  input: {
    name?: string;
    endpoint?: string;
    region?: string;
    bucket?: string;
    prefix?: string;
    accessKeyEnc?: string;
    secretKeyEnc?: string;
    forcePathStyle?: boolean;
    enabled?: boolean;
  }
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [Date.now()];
  const map: Array<[keyof typeof input, string]> = [
    ['name', 'name'],
    ['endpoint', 'endpoint'],
    ['region', 'region'],
    ['bucket', 'bucket'],
    ['prefix', 'prefix'],
    ['accessKeyEnc', 'access_key'],
    ['secretKeyEnc', 'secret_key']
  ];
  for (const [key, column] of map) {
    const value = input[key];
    if (value !== undefined) {
      sets.push(`${column} = ?`);
      values.push(value as string);
    }
  }
  if (input.forcePathStyle !== undefined) {
    sets.push('force_path_style = ?');
    values.push(input.forcePathStyle ? 1 : 0);
  }
  if (input.enabled !== undefined) {
    sets.push('enabled = ?');
    values.push(input.enabled ? 1 : 0);
  }
  values.push(id);
  await db.prepare(`UPDATE storage_sources SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function deleteStorageSource(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM storage_sources WHERE id = ?').bind(id).run();
}

export async function updateScanState(
  db: D1Database,
  id: string,
  cursor: string | null,
  error: string | null
): Promise<void> {
  await db
    .prepare('UPDATE storage_sources SET scan_cursor = ?, last_scan_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
    .bind(cursor, Date.now(), error, Date.now(), id)
    .run();
}
