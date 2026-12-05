import type { Env } from '../types';
import { decodeGbk } from '../utils/gbk';
import { createChapterStream } from './chapterize';
import { clearDerived, createDerivedWriter } from './derived';
import { sniffMetadataFromText, type SniffedMetadata } from './filename';
import { decodeText } from './txt';

const DEFAULT_CHUNK_BYTES = 15 * 1024 * 1024;
const SAMPLE_BYTES = 64 * 1024;

export interface TxtStreamResult {
  encoding: string;
  chapterCount: number;
  totalChars: number;
  wordCount: number;
  sniffed: SniffedMetadata;
  strategy: 'headings' | 'sections' | 'chunks';
}

async function readRange(
  env: Env,
  key: string,
  offset: number,
  length: number
): Promise<Uint8Array | null> {
  const object = await env.MEDIA_PRIVATE.get(key, { range: { offset, length } });
  if (!object) return null;
  return new Uint8Array(await object.arrayBuffer());
}

function decodeChunk(bytes: Uint8Array, encoding: string): string {
  if (encoding === 'gb18030') return decodeGbk(bytes);
  if (encoding === 'big5') {
    try {
      return new TextDecoder('big5').decode(bytes);
    } catch {
      return decodeGbk(bytes);
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * 大 TXT 分段解析：按字节区间读取，区间尽量落在换行处，逐段解码并增量切章。
 * 内存占用只与单个分片和当前章节有关，不再随整书大小线性增长。
 */
export async function parseTxtStreamed(
  env: Env,
  bookId: string,
  fileKey: string,
  fileSize: number,
  chunkBytes = DEFAULT_CHUNK_BYTES
): Promise<TxtStreamResult> {
  const sizePerChunk = Math.max(4 * 1024 * 1024, chunkBytes);
  const maxChunkBytes = sizePerChunk * 4;
  const firstLength = Math.min(sizePerChunk, fileSize);
  const firstBytes = await readRange(env, fileKey, 0, firstLength);
  if (!firstBytes) throw new Error('读取原始文件失败');

  // 用对齐到换行的样本做编码探测，避免截断多字节字符导致误判
  let sample = firstBytes.subarray(0, Math.min(firstBytes.length, SAMPLE_BYTES));
  const sampleNewline = sample.lastIndexOf(0x0a);
  if (sampleNewline > 0) sample = sample.subarray(0, sampleNewline + 1);
  else if (sample.length > 8) sample = sample.subarray(0, sample.length - 4);
  const detected = decodeText(sample);
  const encoding = detected.encoding;
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    throw new Error('UTF-16 大文件暂不支持流式解析，请转为 UTF-8 或 GBK 后重新导入');
  }
  const sniffed = sniffMetadataFromText(detected.text.slice(0, 12_000));

  await clearDerived(env, bookId);
  const writer = createDerivedWriter(env, bookId);
  const stream = createChapterStream(async chapter => {
    await writer.addChapter(chapter);
  });

  let offset = 0;
  let first = true;
  while (offset < fileSize) {
    const initial: Uint8Array | null = first
      ? firstBytes
      : await readRange(env, fileKey, offset, Math.min(sizePerChunk, fileSize - offset));
    if (!initial || !initial.length) throw new Error('读取文件分片失败');
    let bytes: Uint8Array = initial;

    let chunkBytes = bytes;
    let consumed = bytes.length;
    const isLast = offset + bytes.length >= fileSize;
    if (!isLast) {
      let lastNewline = bytes.lastIndexOf(0x0a);
      // 极端长行：逐步扩大分片直到找到换行，最大 16MB
      while (lastNewline < 0 && offset + consumed < fileSize && consumed < maxChunkBytes) {
        const moreLength = Math.min(consumed, fileSize - (offset + consumed));
        const more = await readRange(env, fileKey, offset + consumed, moreLength);
        if (!more || !more.length) break;
        const merged: Uint8Array = new Uint8Array(bytes.length + more.length);
        merged.set(bytes);
        merged.set(more, bytes.length);
        bytes = merged;
        consumed = merged.length;
        lastNewline = bytes.lastIndexOf(0x0a);
      }
      if (lastNewline < 0) {
        throw new Error(`文件中存在超过 ${Math.round(maxChunkBytes / 1024 / 1024)}MB 的单行，无法分段解析`);
      }
      chunkBytes = bytes.subarray(0, lastNewline + 1);
      consumed = lastNewline + 1;
    }

    let toDecode = chunkBytes;
    if (first && encoding === 'utf-8-bom' && toDecode.length >= 3) toDecode = toDecode.subarray(3);
    const text = decodeChunk(toDecode, encoding === 'utf-8-bom' ? 'utf-8' : encoding);
    await stream.push(text);
    offset += consumed;
    first = false;
  }

  const summary = await stream.finish();
  await writer.finish({ totalChars: summary.totalChars, wordCount: summary.wordCount });
  return { encoding, ...summary, sniffed };
}
