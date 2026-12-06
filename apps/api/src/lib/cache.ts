import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';

interface EdgeCacheOptions {
  /** 返回 false 时跳过缓存，用于搜索等参数空间过大的请求。 */
  cacheable?: (url: URL) => boolean;
}

/** 超过该体积的响应只回源不缓存，避免把大章节内容常驻边缘缓存。 */
const MAX_CACHE_BYTES = 512 * 1024;

/**
 * 公开读接口的边缘缓存：TTL 内命中直接返回，减少 D1 往返。
 * 后台写入不主动清理缓存，依赖较短 TTL 自然过期，避免引入跨 isolate 的失效复杂度。
 */
export function edgeCache(ttlSeconds: number, options: EdgeCacheOptions = {}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method !== 'GET') return next();
    const url = new URL(c.req.url);
    if (options.cacheable && !options.cacheable(url)) return next();

    // workers-types 尚未声明 caches.default，运行时由 Workers 提供
    const cache =
      typeof caches === 'undefined'
        ? undefined
        : (caches as unknown as { default?: Cache }).default;
    const key = new Request(url.toString(), { method: 'GET', headers: { accept: 'application/json' } });

    if (cache) {
      try {
        const hit = await cache.match(key);
        if (hit) {
          const headers = new Headers(hit.headers);
          // 浏览器端不缓存 API JSON，避免 Cloudflare 的 Browser Cache TTL 覆盖短 TTL。
          headers.set('Cache-Control', 'no-store');
          headers.set('X-Edge-Cache', 'HIT');
          c.res = new Response(hit.body, { status: hit.status, headers });
          return;
        }
      } catch {
        // 缓存不可用时直接回源，不能影响正常请求
      }
    }

    await next();

    const response = c.res;
    if (!cache || !response || response.status !== 200) return;

    const headers = new Headers(response.headers);
    headers.set('Cache-Control', `public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`);

    // 必须先读完 body 再分别构造响应：直接复用 response.body 会导致流被消费两次。
    const body = await response.arrayBuffer();
    const servedHeaders = new Headers(headers);
    servedHeaders.set('Cache-Control', 'no-store');
    servedHeaders.set('X-Edge-Cache', 'MISS');
    c.res = new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: servedHeaders
    });

    if (body.byteLength > MAX_CACHE_BYTES) return;

    const cached = new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
    try {
      c.executionCtx.waitUntil(cache.put(key, cached).catch(() => undefined));
    } catch {
      // 非 Worker 运行时（例如单元测试）没有 ExecutionContext，忽略缓存写入
    }
  };
}
