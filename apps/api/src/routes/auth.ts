import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { AppError } from '@inkseek/shared';
import { changePasswordSchema, loginSchema, registerSchema, setupSchema, updateProfileSchema } from '@inkseek/shared';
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
  deleteUserSessions,
  findSessionUser,
  findUserByEmail,
  findUserById,
  recordLoginAttempt,
  updateUserLastLogin,
  updateUserPassword,
  updateUserProfile
} from '../repositories/users';
import { getSettings, settingBool } from '../repositories/settings';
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
  return {
    id: session.user_id,
    email: session.email,
    role: session.role,
    displayName: session.display_name,
    sessionId: session.session_id
  };
}

authRoutes.get('/status', async c => {
  const [users, user, settings] = await Promise.all([
    countUsers(c.env.DB),
    currentUser(c),
    getSettings(c.env.DB)
  ]);
  return ok(c, {
    setupRequired: users === 0,
    allowRegistration: settingBool(settings, 'allow_registration', true),
    authenticated: Boolean(user),
    user: user ? { id: user.id, email: user.email, role: user.role, displayName: user.displayName } : null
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
  if (user && user.status === 'disabled') {
    throw new AppError('FORBIDDEN', '账号已被禁用，请联系管理员');
  }
  const valid = user ? await verifyPassword(input.password, user.password_hash) : false;
  await recordLoginAttempt(c.env.DB, { ip, email: input.email, success: valid, timestamp: now });
  if (!user || !valid) throw new AppError('UNAUTHORIZED', '邮箱或密码错误');

  const token = randomToken(32);
  await Promise.all([
    createSession(c.env.DB, {
      id: uuid(),
      userId: user.id,
      tokenHash: await sha256Hex(token),
      expiresAt: now + SESSION_TTL_MS,
      ip,
      userAgent: c.req.header('user-agent') || null,
      timestamp: now
    }),
    updateUserLastLogin(c.env.DB, user.id, now)
  ]);
  setSessionCookie(c, token);
  await logAudit(c.env.DB, { actorId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, ip });
  return ok(c, {
    token,
    user: { id: user.id, email: user.email, role: user.role, displayName: user.display_name }
  });
});

authRoutes.post('/register', async c => {
  const settings = await getSettings(c.env.DB);
  if (!settingBool(settings, 'allow_registration', true)) {
    throw new AppError('FORBIDDEN', '站点暂未开放新用户注册');
  }
  const input = await parseJsonBody(c, registerSchema);
  const ip = clientIp(c);
  const now = Date.now();
  const failures = await countRecentFailures(c.env.DB, ip, now - 15 * 60 * 1000);
  if (failures >= 10) throw new AppError('RATE_LIMITED', '操作过于频繁，请稍后再试');

  const existing = await findUserByEmail(c.env.DB, input.email);
  if (existing) throw new AppError('CONFLICT', '该邮箱已被注册');

  const userId = uuid();
  const email = input.email.toLowerCase();
  const displayName = input.displayName?.trim() || email.split('@')[0] || '读者';
  await createUser(c.env.DB, {
    id: userId,
    email,
    displayName,
    passwordHash: await hashPassword(input.password),
    role: 'user',
    status: 'active',
    timestamp: now
  });

  const token = randomToken(32);
  await Promise.all([
    createSession(c.env.DB, {
      id: uuid(),
      userId,
      tokenHash: await sha256Hex(token),
      expiresAt: now + SESSION_TTL_MS,
      ip,
      userAgent: c.req.header('user-agent') || null,
      timestamp: now
    }),
    updateUserLastLogin(c.env.DB, userId, now)
  ]);
  setSessionCookie(c, token);
  await logAudit(c.env.DB, { actorId: userId, action: 'auth.register', targetType: 'user', targetId: userId, ip });
  return ok(c, { token, user: { id: userId, email, role: 'user', displayName } }, 201);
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

authRoutes.patch('/profile', authMiddleware, async c => {
  const current = c.get('user')!;
  const input = await parseJsonBody(c, updateProfileSchema);
  const displayName = input.displayName === undefined ? current.displayName || null : input.displayName?.trim() || null;
  await updateUserProfile(c.env.DB, current.id, displayName);
  return ok(c, { user: { ...current, displayName } });
});

authRoutes.post('/password', authMiddleware, async c => {
  const current = c.get('user')!;
  const input = await parseJsonBody(c, changePasswordSchema);
  const user = await findUserById(c.env.DB, current.id);
  if (!user) throw new AppError('NOT_FOUND');
  const valid = await verifyPassword(input.currentPassword, user.password_hash);
  if (!valid) throw new AppError('UNAUTHORIZED', '当前密码不正确');
  await updateUserPassword(c.env.DB, current.id, await hashPassword(input.newPassword));
  await deleteUserSessions(c.env.DB, current.id);
  clearSessionCookie(c);
  await logAudit(c.env.DB, {
    actorId: current.id,
    action: 'auth.password_change',
    targetType: 'user',
    targetId: current.id,
    ip: clientIp(c)
  });
  return ok(c, { updated: true });
});
