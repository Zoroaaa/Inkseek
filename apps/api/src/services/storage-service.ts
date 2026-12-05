import { AppError } from '@inkseek/shared';
import type { Env } from '../types';
import { decryptSecret, encryptSecret } from '../lib/crypto';
import type { StorageSourceRow } from '../repositories/sources';
import { getStorageSource, updateScanState } from '../repositories/sources';
import { createImportItem } from '../repositories/imports';
import { getS3Object, listS3Objects, testS3, type S3Config } from '../providers/storage/s3';
import { createBookFromBytes } from './import-service';
import { enqueueScan } from './jobs';

const MAX_SCAN_FILE_BYTES = 50 * 1024 * 1024;
const SCAN_BATCH = 20;

function credentialsKey(env: Env): string {
  if (!env.CREDENTIALS_KEY) {
    throw new AppError('STORAGE_ERROR', '未配置 CREDENTIALS_KEY，无法读写存储源密钥');
  }
  return env.CREDENTIALS_KEY;
}

export async function encryptStorageCredentials(
  env: Env,
  accessKey: string,
  secretKey: string
): Promise<{ accessKeyEnc: string; secretKeyEnc: string }> {
  const key = credentialsKey(env);
  return {
    accessKeyEnc: await encryptSecret(accessKey, key),
    secretKeyEnc: await encryptSecret(secretKey, key)
  };
}

export async function buildS3Config(env: Env, source: StorageSourceRow): Promise<S3Config> {
  const key = credentialsKey(env);
  const [accessKey, secretKey] = await Promise.all([
    decryptSecret(source.access_key, key),
    decryptSecret(source.secret_key, key)
  ]);
  return {
    endpoint: source.endpoint,
    region: source.region,
    bucket: source.bucket,
    forcePathStyle: source.force_path_style === 1,
    accessKey,
    secretKey
  };
}

export async function testStorageSource(env: Env, source: StorageSourceRow): Promise<{ ok: boolean; error?: string }> {
  try {
    const config = await buildS3Config(env, source);
    return await testS3(config);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'unknown' };
  }
}

function shouldImport(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.endsWith('.txt') || lower.endsWith('.epub');
}

/** 每次只处理 20 个对象，剩下的通过 continuation token 续跑，避免单次任务超时。 */
export async function processS3ScanJob(env: Env, sourceId: string, cursor: string | null): Promise<void> {
  const source = await getStorageSource(env.DB, sourceId);
  if (!source || source.enabled !== 1) return;
  const config = await buildS3Config(env, source);

  try {
    const listing = await listS3Objects(config, source.prefix, cursor, SCAN_BATCH);
    for (const object of listing.objects) {
      if (!shouldImport(object.key) || object.size > MAX_SCAN_FILE_BYTES) continue;
      try {
        const response = await getS3Object(config, object.key);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const filename = object.key.split('/').pop() || object.key;
        await createBookFromBytes(env, {
          filename,
          bytes,
          sourceType: 's3',
          sourcePath: object.key,
          sourceMeta: { sourceId: source.id, sourceName: source.name, size: object.size }
        });
      } catch (error) {
        await createImportItem(env.DB, {
          bookId: null,
          filename: object.key.split('/').pop() || object.key,
          sourceType: 's3',
          sourcePath: object.key,
          status: 'failed',
          evidence: {
            sourceId,
            error: error instanceof Error ? error.message.slice(0, 500) : 'unknown'
          }
        });
      }
    }

    await updateScanState(env.DB, source.id, listing.nextCursor, null);
    if (listing.truncated && listing.nextCursor) {
      await enqueueScan(env, source.id, listing.nextCursor);
    }
  } catch (error) {
    await updateScanState(env.DB, source.id, cursor, error instanceof Error ? error.message.slice(0, 500) : 'unknown');
    throw error;
  }
}
