import type { Context } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { SESSION_COOKIE } from '../middleware/auth';

const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function setSessionCookie(c: Context, token: string): void {
  const secure = new URL(c.req.url).protocol === 'https:';
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export const SESSION_TTL_MS = MAX_AGE_SECONDS * 1000;
