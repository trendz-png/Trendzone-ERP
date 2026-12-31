import { Db } from './db';

export interface AuditMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export async function audit(
  db: Db,
  actor: { id: string; email: string } | { id: null; email: string },
  action: string,
  entityType: string,
  entityId: string | null,
  outcome: 'success' | 'denied' | 'failed' = 'success',
  reason?: string | null,
  details?: unknown,
  meta?: AuditMeta,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_events (actor_id, actor_label, action, entity_type, entity_id, outcome, reason, details, ip_address, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      actor.id, actor.email, action, entityType, entityId, outcome, reason ?? null,
      details === undefined ? null : JSON.stringify(details),
      meta?.ip ?? null, meta?.userAgent ? String(meta.userAgent).slice(0, 500) : null,
    ],
  );
}
