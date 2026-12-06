import type { Env } from '../types';
import { enqueueJob } from './jobs';

export type StorageBucketKey = 'private' | 'public';

export interface StorageDistributionItem {
  id: string;
  label: string;
  count: number;
  bytes: number;
}

export interface StorageInventoryItem {
  bucket: StorageBucketKey;
  bucketName: string;
  scannedAt: number;
  objectCount: number;
  totalBytes: number;
  distribution: StorageDistributionItem[];
  orphanCount: number;
  orphanBytes: number;
  orphanSamples: string[];
}

const GROUPS: Record<string, { id: string; label: string }> = {
  library: { id: 'library', label: '分类原文' },
  inbox: { id: 'inbox', label: '待整理原文' },
  originals: { id: 'originals', label: '历史原文' },
  derived: { id: 'derived', label: '章节分块' },
  covers: { id: 'covers', label: '封面' }
};

function groupOfKey(key: string): { id: string; label: string } {
  const root = key.split('/')[0] || '';
  return GROUPS[root] || { id: 'other', label: '其他对象' };
}

/** 从 R2 key 中解析 bookId；无法解析时返回 null，避免误删手工对象。 */
export function bookIdFromKey(key: string): string | null {
  const parts = key.split('/');
  const root = parts[0] || '';
  if (root === 'library') return parts[2] || null;
  if (root === 'inbox' || root === 'originals' || root === 'derived' || root === 'covers') {
    return parts[1] || null;
  }
  return null;
}

async function scanBucket(
  env: Env,
  bucket: R2Bucket,
  key: StorageBucketKey,
  bucketName: string,
  bookIds: Set<string>
): Promise<StorageInventoryItem> {
  const distribution = new Map<string, StorageDistributionItem>();
  let objectCount = 0;
  let totalBytes = 0;
  let orphanCount = 0;
  let orphanBytes = 0;
  const orphanSamples: string[] = [];

  let cursor: string | undefined;
  do {
    const listing = await bucket.list({ cursor });
    for (const object of listing.objects) {
      objectCount += 1;
      totalBytes += object.size;
      const group = groupOfKey(object.key);
      const current = distribution.get(group.id) || { ...group, count: 0, bytes: 0 };
      current.count += 1;
      current.bytes += object.size;
      distribution.set(group.id, current);

      const bookId = bookIdFromKey(object.key);
      if (bookId && !bookIds.has(bookId)) {
        orphanCount += 1;
        orphanBytes += object.size;
        if (orphanSamples.length < 100) orphanSamples.push(object.key);
      }
    }
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);

  const scannedAt = Date.now();
  await env.DB.prepare(
    `INSERT INTO storage_inventory
       (bucket, bucket_name, scanned_at, object_count, total_bytes, distribution, orphan_count, orphan_bytes, orphan_samples)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(bucket) DO UPDATE SET
       bucket_name = excluded.bucket_name,
       scanned_at = excluded.scanned_at,
       object_count = excluded.object_count,
       total_bytes = excluded.total_bytes,
       distribution = excluded.distribution,
       orphan_count = excluded.orphan_count,
       orphan_bytes = excluded.orphan_bytes,
       orphan_samples = excluded.orphan_samples`
  )
    .bind(
      key,
      bucketName,
      scannedAt,
      objectCount,
      totalBytes,
      JSON.stringify([...distribution.values()].sort((a, b) => b.bytes - a.bytes)),
      orphanCount,
      orphanBytes,
      JSON.stringify(orphanSamples)
    )
    .run();

  return {
    bucket: key,
    bucketName,
    scannedAt,
    objectCount,
    totalBytes,
    distribution: [...distribution.values()].sort((a, b) => b.bytes - a.bytes),
    orphanCount,
    orphanBytes,
    orphanSamples
  };
}

export async function processStorageInventoryJob(env: Env): Promise<void> {
  const rows = await env.DB.prepare('SELECT id FROM books').all<{ id: string }>();
  const bookIds = new Set(rows.results.map(row => row.id));
  await Promise.all([
    scanBucket(env, env.MEDIA_PRIVATE, 'private', env.PRIVATE_BUCKET_NAME || 'inkseek-private', bookIds),
    scanBucket(env, env.MEDIA_PUBLIC, 'public', env.PUBLIC_BUCKET_NAME || 'inkseek-public', bookIds)
  ]);
}

export async function listStorageInventory(env: Env): Promise<StorageInventoryItem[]> {
  const rows = await env.DB.prepare('SELECT * FROM storage_inventory ORDER BY bucket ASC').all<{
    bucket: string;
    bucket_name: string;
    scanned_at: number;
    object_count: number;
    total_bytes: number;
    distribution: string;
    orphan_count: number;
    orphan_bytes: number;
    orphan_samples: string;
  }>();
  return rows.results.map(row => ({
    bucket: row.bucket === 'private' ? 'private' : 'public',
    bucketName: row.bucket_name,
    scannedAt: row.scanned_at,
    objectCount: row.object_count,
    totalBytes: row.total_bytes,
    distribution: JSON.parse(row.distribution || '[]') as StorageDistributionItem[],
    orphanCount: row.orphan_count,
    orphanBytes: row.orphan_bytes,
    orphanSamples: JSON.parse(row.orphan_samples || '[]') as string[]
  }));
}

async function cleanupBucket(bucket: R2Bucket, bookIds: Set<string>): Promise<{ deleted: number; bytes: number }> {
  let deleted = 0;
  let bytes = 0;
  let cursor: string | undefined;
  do {
    const listing = await bucket.list({ cursor });
    const keys: string[] = [];
    for (const object of listing.objects) {
      const bookId = bookIdFromKey(object.key);
      if (!bookId || bookIds.has(bookId)) continue;
      keys.push(object.key);
      bytes += object.size;
    }
    if (keys.length) await bucket.delete(keys);
    deleted += keys.length;
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);
  return { deleted, bytes };
}

export async function processStorageOrphanCleanupJob(
  env: Env
): Promise<{ deleted: number; bytes: number }> {
  const rows = await env.DB.prepare('SELECT id FROM books').all<{ id: string }>();
  const bookIds = new Set(rows.results.map(row => row.id));
  const [privateResult, publicResult] = await Promise.all([
    cleanupBucket(env.MEDIA_PRIVATE, bookIds),
    cleanupBucket(env.MEDIA_PUBLIC, bookIds)
  ]);
  return {
    deleted: privateResult.deleted + publicResult.deleted,
    bytes: privateResult.bytes + publicResult.bytes
  };
}

export function enqueueStorageInventory(env: Env): Promise<string> {
  return enqueueJob(env, 'storage_inventory');
}

export function enqueueStorageOrphanCleanup(env: Env): Promise<string> {
  return enqueueJob(env, 'storage_orphan_cleanup');
}
