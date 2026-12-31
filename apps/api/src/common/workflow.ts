/** Helpers shared by the purchasing and inventory modules. */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { audit } from './audit';
import { CurrentUser } from './access';
import { Db, insert, one, rows, tx } from './db';

export const SYSTEM_ACTOR_REASON = 'system';

/**
 * Runs `work` once per (user, key). A retry with the same key returns the first result instead of posting again.
 * Without a key the work simply runs in a transaction.
 */
export async function once<T>(user: CurrentUser, key: string | undefined, scope: string, work: (db: PoolClient) => Promise<T>): Promise<T> {
  if (key && key.length > 100) throw new BadRequestException('Idempotency key is too long');
  return tx(async (db) => {
    if (!key) return work(db);
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`idem:${user.id}:${key}`]);
    const found = await one(db, `SELECT scope, response FROM idempotency_keys WHERE actor_id = $1 AND key = $2`, [user.id, key]);
    if (found) {
      if (found.scope !== scope) throw new ConflictException('This idempotency key was used for a different request');
      return found.response as T;
    }
    const result = await work(db);
    await db.query(`INSERT INTO idempotency_keys (actor_id, key, scope, response) VALUES ($1,$2,$3,$4)`,
      [user.id, key, scope, JSON.stringify(result ?? null)]);
    return result;
  });
}

export const docEvent = (db: Db, entityType: string, entityId: string, actor: { id: string } | null, stage: string, remarks?: string | null, details?: unknown) =>
  insert(db, 'document_events', {
    entity_type: entityType, entity_id: entityId, actor_id: actor?.id ?? null, stage, remarks: remarks ?? null,
    details: details === undefined ? null : JSON.stringify(details),
  });

export async function notifyUsers(db: Db, userIds: string[], title: string, link: string) {
  for (const userId of new Set(userIds)) await insert(db, 'notifications', { user_id: userId, title, link });
}

/** Adds a line to the sales order timeline for work done elsewhere (warehouse, purchasing). */
export async function orderEvent(db: Db, actor: { id: string }, orderId: string, department: string, stage: string, remarks?: string | null, sourceType = 'sales_order', sourceId?: string) {
  const lines = await one(db, `SELECT coalesce(sum(quantity),0) AS quantity FROM sales_order_lines WHERE sales_order_id = $1`, [orderId]);
  await insert(db, 'order_events', {
    sales_order_id: orderId, actor_id: actor.id, department, stage, remarks: remarks ?? null, pending_quantity: lines.quantity,
    customer_visible: false, source_type: sourceType, source_id: sourceId ?? orderId,
  });
}

/** Active users whose role grants `module:action` over the branch. */
export async function usersWith(db: Db, module: string, action: string, branchId: string, exclude: (string | null | undefined)[] = []): Promise<string[]> {
  const found = await rows(db,
    `SELECT DISTINCT u.id FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN role_permissions p ON p.role_code = ur.role_code AND p.module = $1 AND p.action = $2
      WHERE u.is_active AND u.id <> ALL($4::uuid[])
        AND (p.scope = 'all' OR EXISTS (SELECT 1 FROM user_branches b WHERE b.user_id = u.id AND b.branch_id = $3))`,
    [module, action, branchId, exclude.filter(Boolean)]);
  return found.map((row) => row.id);
}

export async function notifyWith(db: Db, module: string, action: string, branchId: string, title: string, link: string, exclude: (string | null | undefined)[] = []) {
  await notifyUsers(db, await usersWith(db, module, action, branchId, exclude), title, link);
}

/** SQL predicate limiting rows to the branches the user may act on. `own` scope is treated as branch scope for stock documents. */
export function branchPredicate(user: CurrentUser, module: string, action: string, branchExpr: string, params: unknown[]): string {
  const scope = user.permissions[`${module}:${action}`];
  if (scope === 'all') return 'TRUE';
  if (!scope) return 'FALSE';
  params.push(user.branchIds);
  return `${branchExpr} = ANY($${params.length}::uuid[])`;
}

export function mayBranch(user: CurrentUser, module: string, action: string, branchId: string): boolean {
  const scope = user.permissions[`${module}:${action}`];
  return scope === 'all' || (!!scope && user.branchIds.includes(branchId));
}

export async function setting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const found = await one(db, `SELECT value FROM settings WHERE key = $1`, [key]);
  return found ? (found.value as T) : fallback;
}

/** Records a refusal outside the rolled-back work so it stays in the audit trail, then throws. */
export async function refuse(db: Db, user: CurrentUser, action: string, entity: string, id: string, reason: string, error: Error): Promise<never> {
  await audit(db, user, action, entity, id, 'denied', reason);
  throw error;
}
