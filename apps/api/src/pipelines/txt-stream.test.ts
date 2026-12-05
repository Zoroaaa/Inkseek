import { describe, expect, it } from 'vitest';
import type { Env } from '../types';
import { encodeGbk } from '../utils/gbk';
import { parseTxtStreamed } from './txt-stream';

function createEnv(bytes: Uint8Array): { env: Env; store: Map<string, string> } {
  const store = new Map<string, string>();
  const bucket = {
    async get(_key: string, options?: R2GetOptions) {
      const offset = options?.range && 'offset' in options.range ? Number(options.range.offset || 0) : 0;
      const length =
        options?.range && 'length' in options.range ? Number(options.range.length || bytes.length) : bytes.length;
      const slice = bytes.subarray(offset, offset + length);
      return {
        size: slice.byteLength,
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        }
      };
    },
    async put(key: string, value: string) {
      store.set(key, value);
      return { key };
    },
    async list(options: { prefix: string }) {
      return {
        objects: [...store.keys()].filter(key => key.startsWith(options.prefix)).map(key => ({ key })),
        truncated: false,
        cursor: undefined
      };
    },
    async delete(keys: string[]) {
      for (const key of keys) store.delete(key);
    }
  };
  return { env: { MEDIA_PRIVATE: bucket } as unknown as Env, store };
}

function buildLargeText(): string {
  const body = '这是一段测试正文内容，用来模拟大文件解析。\n'.repeat(4_000);
  const chapters = Array.from(
    { length: 50 },
    (_, index) => `第${index + 1}章 标题${index + 1}\n${body}`
  ).join('');
  return `书名：测试大文件\n作者：测试作者\n\n${chapters}`;
}

function expectLargeResult(result: Awaited<ReturnType<typeof parseTxtStreamed>>, store: Map<string, string>): void {
  expect(result.chapterCount).toBe(50);
  expect(result.totalChars).toBeGreaterThan(4 * 1024 * 1024);
  expect(result.sniffed.title).toBe('测试大文件');
  expect(result.sniffed.author).toBe('测试作者');

  const manifestRaw = store.get('derived/book-1/manifest.json');
  expect(manifestRaw).toBeTruthy();
  const manifest = JSON.parse(manifestRaw || '{}') as { chapterCount: number; chapters: Array<{ title: string }> };
  expect(manifest.chapterCount).toBe(50);
  expect(manifest.chapters[0]?.title).toBe('第1章 标题1');
  expect(manifest.chapters[49]?.title).toBe('第50章 标题50');
}

describe('txt stream parser', () => {
  it('分段读取并解析 UTF-8 大文件', async () => {
    const bytes = new TextEncoder().encode(buildLargeText());
    const { env, store } = createEnv(bytes);

    const result = await parseTxtStreamed(env, 'book-1', 'file.txt', bytes.length, 1024 * 1024);

    expect(result.encoding).toBe('utf-8');
    expectLargeResult(result, store);
  });

  it('分段读取并解析 GBK 大文件', async () => {
    const bytes = encodeGbk(buildLargeText());
    const { env, store } = createEnv(bytes);

    const result = await parseTxtStreamed(env, 'book-1', 'file.txt', bytes.length, 1024 * 1024);

    expect(result.encoding).toBe('gb18030');
    expectLargeResult(result, store);
  });
});
