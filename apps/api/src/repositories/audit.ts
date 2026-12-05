import { uuid } from '../lib/ids';

export interface AuditRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: string;
  ip: string | null;
  created_at: number;
}

export async function logAudit(
  db: D1Database,
  input: {
    actorId?: string | null;
    action: string;
    targetType?: string | null;
    targetId?: string | null;
    detail?: Record<string, unknown>;
    ip?: string | null;
  }
): Promise<void> {
  await db
    .prepare('INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(
      uuid(),
      input.actorId || null,
      input.action,
      input.targetType || null,
      input.targetId || null,
      JSON.stringify(input.detail || {}),
      input.ip || null,
      Date.now()
    )
    .run();
}

export async function listAudit(
  db: D1Database,
  input: { page: number; pageSize: number }
): Promise<{ rows: AuditRow[]; total: number }> {
  const count = await db.prepare('SELECT COUNT(*) AS count FROM audit_logs').first<{ count: number }>();
  const rows = await db
    .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .bind(input.pageSize, (input.page - 1) * input.pageSize)
    .all<AuditRow>();
  return { rows: rows.results, total: count?.count ?? 0 };
}
