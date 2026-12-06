export interface UserRow {
  id: string;
  email: string;
  display_name: string | null;
  password_hash: string;
  role: string;
  status: string;
  last_login_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface SessionUserRow {
  session_id: string;
  user_id: string;
  email: string;
  display_name: string | null;
  role: string;
  status: string;
  expires_at: number;
}

export async function countUsers(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM users').first<{ count: number }>();
  return row?.count ?? 0;
}

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE email = ?').bind(email.toLowerCase()).first<UserRow>();
}

export async function findUserById(db: D1Database, id: string): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
}

export async function createUser(
  db: D1Database,
  input: {
    id: string;
    email: string;
    displayName?: string | null;
    passwordHash: string;
    role?: string;
    status?: string;
    timestamp: number;
  }
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO users (id, email, display_name, password_hash, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      input.id,
      input.email.toLowerCase(),
      input.displayName || null,
      input.passwordHash,
      input.role || 'admin',
      input.status || 'active',
      input.timestamp,
      input.timestamp
    )
    .run();
}

export async function updateUserLastLogin(db: D1Database, id: string, timestamp: number): Promise<void> {
  await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(timestamp, id).run();
}

export async function updateUserProfile(
  db: D1Database,
  id: string,
  displayName: string | null
): Promise<void> {
  await db
    .prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?')
    .bind(displayName, Date.now(), id)
    .run();
}

export async function updateUserPassword(db: D1Database, id: string, passwordHash: string): Promise<void> {
  await db
    .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .bind(passwordHash, Date.now(), id)
    .run();
}

export async function countActiveAdmins(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'")
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function listUsersPaged(
  db: D1Database,
  input: { q?: string; role?: string; status?: string; page: number; pageSize: number }
): Promise<{ rows: UserRow[]; total: number }> {
  const where: string[] = ['1 = 1'];
  const bindings: Array<string | number> = [];
  if (input.role) {
    where.push('role = ?');
    bindings.push(input.role);
  }
  if (input.status) {
    where.push('status = ?');
    bindings.push(input.status);
  }
  if (input.q) {
    const like = `%${input.q.replace(/[%_\\]/g, '\\$&')}%`;
    where.push("(email LIKE ? ESCAPE '\\' OR COALESCE(display_name, '') LIKE ? ESCAPE '\\')");
    bindings.push(like, like);
  }
  const whereSql = where.join(' AND ');
  const count = await db
    .prepare(`SELECT COUNT(*) AS count FROM users WHERE ${whereSql}`)
    .bind(...bindings)
    .first<{ count: number }>();
  const rows = await db
    .prepare(`SELECT * FROM users WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .bind(...bindings, input.pageSize, (input.page - 1) * input.pageSize)
    .all<UserRow>();
  return { rows: rows.results, total: count?.count ?? 0 };
}

export async function updateUserAdmin(
  db: D1Database,
  id: string,
  input: { displayName?: string | null; role?: string; status?: string; passwordHash?: string }
): Promise<void> {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [Date.now()];
  if (input.displayName !== undefined) {
    sets.push('display_name = ?');
    values.push(input.displayName);
  }
  if (input.role !== undefined) {
    sets.push('role = ?');
    values.push(input.role);
  }
  if (input.status !== undefined) {
    sets.push('status = ?');
    values.push(input.status);
  }
  if (input.passwordHash !== undefined) {
    sets.push('password_hash = ?');
    values.push(input.passwordHash);
  }
  values.push(id);
  await db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function deleteUserSessions(db: D1Database, userId: string, exceptSessionId?: string): Promise<void> {
  if (exceptSessionId) {
    await db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(userId, exceptSessionId).run();
  } else {
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
  }
}

export async function deleteUserRow(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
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
      `SELECT s.id AS session_id, s.user_id, u.email, u.display_name, u.role, u.status, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`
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
