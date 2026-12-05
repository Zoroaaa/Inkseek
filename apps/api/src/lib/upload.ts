import type { Context } from 'hono';
import { AppError } from '@inkseek/shared';

export interface UploadPayload {
  filename: string;
  bytes: Uint8Array;
  hash?: string;
  mime?: string;
  batchId?: string;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 同时支持浏览器 FormData 与 CLI 的原始二进制上传。 */
export async function readUpload(c: Context): Promise<UploadPayload> {
  const contentType = c.req.header('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    const body = await c.req.parseBody();
    const file = body['file'];
    if (!file || typeof file === 'string' || !('arrayBuffer' in file)) {
      throw new AppError('VALIDATION_ERROR', '缺少 file 字段');
    }
    const upload = file as File;
    const hash = typeof body['hash'] === 'string' ? body['hash'] : undefined;
    const batchId =
      typeof body['batchId'] === 'string' ? body['batchId'] : c.req.header('x-batch-id') || undefined;
    return {
      filename: upload.name || safeDecode(c.req.header('x-file-name') || 'upload.txt'),
      bytes: new Uint8Array(await upload.arrayBuffer()),
      hash,
      mime: upload.type || undefined,
      batchId
    };
  }

  const filename = c.req.header('x-file-name');
  if (!filename) throw new AppError('VALIDATION_ERROR', '缺少 x-file-name 请求头');
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (!bytes.byteLength) throw new AppError('VALIDATION_ERROR', '上传内容为空');
  return {
    filename: safeDecode(filename),
    bytes,
    hash: c.req.header('x-file-hash') || undefined,
    mime: c.req.header('x-file-type') || undefined,
    batchId: c.req.header('x-batch-id') || undefined
  };
}
