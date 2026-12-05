import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { AppError } from '@inkseek/shared';
import { loginSchema, setupSchema } from '@inkseek/shared';
import type { AppEnv } from '../types';
import { parseJsonBody } from '../lib/validation';
import { ok } from '../lib/response';
import { hashPassword, verifyPassword } from '../lib/password';
import { randomToken, sha256Hex, uuid } from '../lib/ids';
import { authMiddleware, SESSION_COOKIE } from '../middleware/auth';
import { clearSessionCookie, setSessionCookie, SESSION_TTL_MS } from '../lib/session-cookie';
import {
  countRecentFailures,
  countUsers,
  createSession,
  createUser,
  deleteSessionByTokenHash,
  findSessionUser,
  findUserByEmail,
  recordLoginAttempt
} from '../repositories/users';
import { logAudit } from '../repositories/audit';

export const authRoutes = new Hono<AppEnv>();

function clientIp(c: Context<AppEnv>): string | null {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || null;
}

async function currentUser(c: Context<AppEnv>) {
  const bearer = c.req.header('authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7).trim() : getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const session = await findSessionUser(c.env.DB, await sha256Hex(token));
  if (!session) return null;
  return { id: session.user_id, email: session.email, role: session.role };
}

authRoutes.get('/status', async c => {
  const [users, user] = await Promise.all([countUsers(c.env.DB), currentUser(c)]);
  return ok(c, {
    setupRequired: users === 0,
    authenticated: Boolean(user),
    user
  });
});

authRoutes.post('/setup', async c => {
  const users = await countUsers(c.env.DB);
  if (users > 0) throw new AppError('SETUP_DONE');
  if (!c.env.SETUP_TOKEN) throw new AppError('SERVICE_UNAVAILABLE', '未配置 SETUP_TOKEN，无法初始化');
  const input = await parseJsonBody(c, setupSchema);
  if (input.token !== c.env.SETUP_TOKEN) throw new AppError('FORBIDDEN', '初始化令牌不正确');

  const timestamp = Date.now();
  const user = {
    id: uuid(),
    email: input.email.toLowerCase(),
    passwordHash: await hashPassword(input.password),
    role: 'admin'
  };
  await createUser(c.env.DB, { ...user, timestamp });

  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  await createSession(c.env.DB, {
    id: uuid(),
    userId: user.id,
    tokenHash,
    expiresAt: timestamp + SESSION_TTL_MS,
    ip: clientIp(c),
    userAgent: c.req.header('user-agent') || null,
    timestamp
  });
  setSessionCookie(c, token);
  await logAudit(c.env.DB, {
    actorId: user.id,
    action: 'auth.setup',
    targetType: 'user',
    targetId: user.id,
    ip: clientIp(c)
  });
  return ok(c, { token, user: { id: user.id, email: user.email, role: user.role } }, 201);
});

authRoutes.post('/login', async c => {
  const input = await parseJsonBody(c, loginSchema);
  const ip = clientIp(c);
  const now = Date.now();
  const failures = await countRecentFailures(c.env.DB, ip, now - 15 * 60 * 1000);
  if (failures >= 10) throw new AppError('RATE_LIMITED', '登录失败次数过多，请 15 分钟后再试');

  const user = await findUserByEmail(c.env.DB, input.email);
  const valid = user ? await verifyPassword(input.password, user.password_hash) : false;
  await recordLoginAttempt(c.env.DB, { ip, email: input.email, success: valid, timestamp: now });
  if (!user || !valid) throw new AppError('UNAUTHORIZED', '邮箱或密码错误');

  const token = randomToken(32);
  await createSession(c.env.DB, {
    id: uuid(),
    userId: user.id,
    tokenHash: await sha256Hex(token),
    expiresAt: now + SESSION_TTL_MS,
    ip,
    userAgent: c.req.header('user-agent') || null,
    timestamp: now
  });
  setSessionCookie(c, token);
  await logAudit(c.env.DB, { actorId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, ip });
  return ok(c, { token, user: { id: user.id, email: user.email, role: user.role } });
});

authRoutes.post('/logout', async c => {
  const bearer = c.req.header('authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7).trim() : getCookie(c, SESSION_COOKIE);
  if (token) await deleteSessionByTokenHash(c.env.DB, await sha256Hex(token));
  clearSessionCookie(c);
  return ok(c, { loggedOut: true });
});

authRoutes.get('/me', authMiddleware, async c => {
  return ok(c, { user: c.get('user') });
});
