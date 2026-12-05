import { decodeGbk } from '../utils/gbk';
import { chapterize, type ChapterizeResult } from './chapterize';
import { sniffMetadataFromText, type SniffedMetadata } from './filename';

export interface TxtParseResult extends ChapterizeResult {
  encoding: string;
  sniffed: SniffedMetadata;
}

function hasUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function utf16Heuristic(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  const sample = bytes.slice(0, 512);
  let evenZeros = 0;
  let oddZeros = 0;
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) {
      if (i % 2 === 0) evenZeros += 1;
      else oddZeros += 1;
    }
  }
  const half = Math.max(1, Math.floor(sample.length / 2));
  if (oddZeros / half > 0.35 && evenZeros / half < 0.1) return 'utf-16le';
  if (evenZeros / half > 0.35 && oddZeros / half < 0.1) return 'utf-16be';
  return null;
}

function countBad(text: string): number {
  const sample = text.slice(0, 4000);
  if (!sample) return 1;
  const bad = (sample.match(/\uFFFD|\?/g) || []).length;
  return bad / sample.length;
}

export function decodeText(bytes: Uint8Array): { text: string; encoding: string } {
  if (hasUtf8Bom(bytes)) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8-bom' };
  }
  const utf16 = utf16Heuristic(bytes);
  if (utf16) {
    return { text: new TextDecoder(utf16).decode(bytes), encoding: utf16 };
  }

  try {
    const sampleEnd = Math.min(bytes.length, 64 * 1024);
    let valid = false;
    // 采样末尾可能截断多字节字符：最多回退 3 字节再严格校验
    for (let trim = 0; trim <= 3 && sampleEnd - trim > 0; trim += 1) {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, sampleEnd - trim));
        valid = true;
        break;
      } catch {
        // 继续回退
      }
    }
    if (valid) {
      return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8' };
    }
  } catch {
    // 非 UTF-8，继续尝试中文编码
  }

  const gbkText = decodeGbk(bytes);
  let best = { text: gbkText, encoding: 'gb18030' };

  try {
    const big5Text = new TextDecoder('big5').decode(bytes);
    if (countBad(big5Text) + 0.01 < countBad(gbkText)) best = { text: big5Text, encoding: 'big5' };
  } catch {
    // workerd 未实现 big5 时忽略
  }

  return best;
}

/** 解析已解码的正文；调用方可在解码后释放原始字节，降低大文件内存峰值。 */
export function parseDecodedText(text: string, encoding: string): TxtParseResult {
  const chapterized = chapterize(text);
  const sniffed = sniffMetadataFromText(text);
  return {
    ...chapterized,
    encoding,
    sniffed
  };
}

export function parseTxt(bytes: Uint8Array): TxtParseResult {
  const { text, encoding } = decodeText(bytes);
  return parseDecodedText(text, encoding);
}
