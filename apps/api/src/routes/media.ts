import type { Context } from 'hono';
import type { AppEnv } from '../types';

/** 只暴露 covers/ 前缀；原文在私有桶，不能通过公开媒体路由访问。 */
export async function mediaHandler(c: Context<AppEnv>): Promise<Response> {
  const path = c.req.path;
  let key = '';
  try {
    key = decodeURIComponent(path.replace(/^\/media\//, ''));
  } catch {
    return new Response('Bad Request', { status: 400 });
  }
  if (!key.startsWith('covers/') || key.includes('..') || key.includes('//')) {
    return new Response('Not Found', { status: 404 });
  }
  const object = await c.env.MEDIA_PUBLIC.get(key);
  if (!object) return new Response('Not Found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('ETag', object.httpEtag);
  headers.set('X-Content-Type-Options', 'nosniff');
  // 历史遗留的 SVG 封面（生成的兜底封面）：禁止脚本与外部资源，直接访问也不会执行
  if (key.toLowerCase().endsWith('.svg')) {
    headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }

  if (c.req.header('if-none-match') === object.httpEtag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(c.req.method === 'HEAD' ? null : object.body, { headers });
}
