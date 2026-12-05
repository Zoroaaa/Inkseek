import type { MiddlewareHandler } from 'hono';
import { AppError } from '@inkseek/shared';
import type { AppEnv } from '../types';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * 写操作防 CSRF：Cookie 会话必须带同源 Origin；Bearer Token 不受浏览器自动携带影响，直接放行。
 */
export const csrfMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) {
    await next();
    return;
  }
  const bearer = c.req.header('authorization');
  if (bearer?.startsWith('Bearer ')) {
    await next();
    return;
  }

  const origin = c.req.header('origin');
  if (!origin) throw new AppError('FORBIDDEN', '缺少 Origin，拒绝写操作');

  const normalize = (value: string) => value.replace(/\/$/, '');
  const originValue = normalize(origin);
  const allowed = new Set([
    normalize(c.env.SITE_URL),
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:8787',
    'http://127.0.0.1:8787'
  ]);
  const localHost = (() => {
    try {
      const host = new URL(originValue).hostname;
      if (host === 'localhost' || host === '127.0.0.1') return true;
      // wrangler dev 会把 Origin 重写成自定义域名的 http 版本；同 host 视为同源
      return host === new URL(c.env.SITE_URL).hostname;
    } catch {
      return false;
    }
  })();
  if (!allowed.has(originValue) && !localHost) {
    console.warn('[inkseek] csrf rejected origin', { origin: originValue, site: c.env.SITE_URL });
    throw new AppError('FORBIDDEN', '来源不被允许');
  }
  await next();
};

export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'SAMEORIGIN');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
};
