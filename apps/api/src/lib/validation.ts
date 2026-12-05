import type { Context } from 'hono';
import { AppError } from '@inkseek/shared';
import type { z } from 'zod';

export async function parseJsonBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new AppError('VALIDATION_ERROR', '请求体必须是合法 JSON');
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new AppError('VALIDATION_ERROR', first?.message || '参数校验失败');
  }
  return result.data;
}

export function parseQuery<T extends z.ZodType>(c: Context, schema: T): z.infer<T> {
  const raw: Record<string, string> = {};
  for (const [key, value] of new URL(c.req.url).searchParams.entries()) raw[key] = value;
  const result = schema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new AppError('VALIDATION_ERROR', first?.message || '参数校验失败');
  }
  return result.data;
}

export function getParam(c: Context, name: string): string {
  const value = c.req.param(name);
  if (!value) throw new AppError('BAD_REQUEST', `缺少参数 ${name}`);
  return value;
}

/** 解析整数查询参数：非法值回退默认值，并夹在允许区间内。 */
export function parseIntParam(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** LIKE 通配符转义，配合 SQL 里的 ESCAPE '\' 使用，避免书名中的 % 和 _ 被当成通配符。 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, char => `\\${char}`);
}
