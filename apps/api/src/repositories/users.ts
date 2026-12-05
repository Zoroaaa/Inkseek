export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: string;
  created_at: number;
  updated_at: number;
}

export interface SessionUserRow {
  session_id: string;
  user_id: string;
  email: string;
  role: string;
  expires_at: number;
}

export async function countUsers(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM users').first<{ count: number }>();
  return row?.count ?? 0;
}

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE email = ?').bind(email.toLowerCase()).first<UserRow>();
}

export async function createUser(
  db: D1Database,
  input: { id: string; email: string; passwordHash: string; role?: string; timestamp: number }
): Promise<void> {
  await db
    .prepare('INSERT INTO users (id, email, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(input.id, input.email.toLowerCase(), input.passwordHash, input.role || 'admin', input.timestamp, input.timestamp)
    .run();
}

export async function createSession(
  db: D1Database,
  input: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: number;
    ip: string | null;
    userAgent: string | null;
    timestamp: number;
  }
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO sessions (id, user_id, token_hash, expires_at, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(input.id, input.userId, input.tokenHash, input.expiresAt, input.ip, input.userAgent, input.timestamp)
    .run();
}

export async function findSessionUser(db: D1Database, tokenHash: string): Promise<SessionUserRow | null> {
  return db
    .prepare(
      `SELECT s.id AS session_id, s.user_id, u.email, u.role, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .bind(tokenHash, Date.now())
    .first<SessionUserRow>();
}

export async function deleteSessionByTokenHash(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function deleteExpiredSessions(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()).run();
}

export async function recordLoginAttempt(
  db: D1Database,
  input: { ip: string | null; email: string | null; success: boolean; timestamp: number }
): Promise<void> {
  await db
    .prepare('INSERT INTO login_attempts (ip, email, success, created_at) VALUES (?, ?, ?, ?)')
    .bind(input.ip, input.email, input.success ? 1 : 0, input.timestamp)
    .run();
}

export async function countRecentFailures(db: D1Database, ip: string | null, since: number): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS count FROM login_attempts WHERE ip = ? AND success = 0 AND created_at > ?')
    .bind(ip, since)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function cleanupLoginAttempts(db: D1Database, before: number): Promise<void> {
  await db.prepare('DELETE FROM login_attempts WHERE created_at < ?').bind(before).run();
}
