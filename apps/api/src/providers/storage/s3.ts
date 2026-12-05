import { AwsClient } from 'aws4fetch';

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  forcePathStyle: boolean;
  accessKey: string;
  secretKey: string;
}

export interface S3ObjectInfo {
  key: string;
  size: number;
  lastModified: string;
}

export interface S3ListResult {
  objects: S3ObjectInfo[];
  truncated: boolean;
  nextCursor: string | null;
}

function encodeKey(key: string): string {
  return key
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

function buildObjectUrl(config: S3Config, key: string, query = ''): string {
  const endpoint = config.endpoint.replace(/\/+$/, '');
  if (config.forcePathStyle) {
    return `${endpoint}/${encodeURIComponent(config.bucket)}/${encodeKey(key)}${query}`;
  }
  const url = new URL(endpoint);
  return `${url.protocol}//${config.bucket}.${url.host}${url.pathname.replace(/\/+$/, '')}/${encodeKey(key)}${query}`;
}

function client(config: S3Config): AwsClient {
  return new AwsClient({
    accessKeyId: config.accessKey,
    secretAccessKey: config.secretKey,
    service: 's3',
    region: config.region || 'auto'
  });
}

function decodeXml(value: string): string {
  return value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
}

export async function listS3Objects(
  config: S3Config,
  prefix: string,
  cursor: string | null,
  maxKeys = 100
): Promise<S3ListResult> {
  const params = new URLSearchParams({ 'list-type': '2', 'max-keys': String(maxKeys) });
  if (prefix) params.set('prefix', prefix);
  if (cursor) params.set('continuation-token', cursor);

  const url = buildObjectUrl(config, '', `?${params.toString()}`);
  const response = await client(config).fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`S3 ListObjectsV2 HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  const xml = await response.text();
  const objects: S3ObjectInfo[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1] || '';
    const key = decodeXml(/<Key>([\s\S]*?)<\/Key>/.exec(block)?.[1] || '');
    if (!key) continue;
    objects.push({
      key,
      size: Number(/<Size>(\d+)<\/Size>/.exec(block)?.[1] || 0),
      lastModified: /<LastModified>([^<]+)<\/LastModified>/.exec(block)?.[1] || ''
    });
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(xml);
  const nextCursor = truncated
    ? decodeXml(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] || '')
    : null;
  return { objects, truncated, nextCursor: nextCursor || null };
}

export async function getS3Object(config: S3Config, key: string): Promise<Response> {
  const response = await client(config).fetch(buildObjectUrl(config, key), {
    method: 'GET',
    signal: AbortSignal.timeout(60_000)
  });
  if (!response.ok) throw new Error(`S3 GET HTTP ${response.status}`);
  return response;
}

export async function testS3(config: S3Config): Promise<{ ok: boolean; error?: string }> {
  try {
    await listS3Objects(config, '', null, 1);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'unknown' };
  }
}
