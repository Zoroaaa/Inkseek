import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { AppError } from '@inkseek/shared';
import type { AppEnv } from '../types';
import { sha256Hex } from '../lib/ids';
import { findSessionUser } from '../repositories/users';

export const SESSION_COOKIE = 'inkseek_session';

export const authMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const bearer = c.req.header('authorization');
  let token: string | undefined;
  let method: 'cookie' | 'bearer' | null = null;

  if (bearer?.startsWith('Bearer ')) {
    token = bearer.slice(7).trim();
    method = 'bearer';
  } else {
    token = getCookie(c, SESSION_COOKIE);
    method = token ? 'cookie' : null;
  }

  if (!token) throw new AppError('UNAUTHORIZED');

  const tokenHash = await sha256Hex(token);
  const session = await findSessionUser(c.env.DB, tokenHash);
  if (!session) throw new AppError('UNAUTHORIZED', '登录已过期，请重新登录');

  c.set('user', { id: session.user_id, email: session.email, role: session.role, displayName: session.display_name });
  if (method) c.set('authMethod', method);
  await next();
};

export const optionalAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const bearer = c.req.header('authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7).trim() : getCookie(c, SESSION_COOKIE);
  if (token) {
    const session = await findSessionUser(c.env.DB, await sha256Hex(token));
    if (session) {
      c.set('user', { id: session.user_id, email: session.email, role: session.role, displayName: session.display_name });
      c.set('authMethod', bearer ? 'bearer' : 'cookie');
    }
  }
  await next();
};

export const adminMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user || user.role !== 'admin') {
    throw new AppError('FORBIDDEN', '需要管理员权限');
  }
  await next();
};
