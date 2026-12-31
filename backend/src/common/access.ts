import {
  applyDecorators, CanActivate, createParamDecorator, ExecutionContext, ForbiddenException,
  Injectable, NotFoundException, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { config } from '../config';
import { audit } from './audit';
import { Db, one, pool, rows } from './db';

export type Scope = 'own' | 'branch' | 'all';
export type Action = 'view' | 'create' | 'edit' | 'submit' | 'approve' | 'reject' | 'cancel' | 'export' | 'delete';

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  roles: string[];
  branchIds: string[];
  permissions: Record<string, Scope>;
  mfaEnabled: boolean;
  mfaSetupRequired: boolean;
  mustChangePassword: boolean;
  sessionHash: string;
}

export const SESSION_COOKIE = 'trendz_session';
export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

const RANK: Record<Scope, number> = { own: 1, branch: 2, all: 3 };

export async function loadUser(db: Db, token: string): Promise<CurrentUser | undefined> {
  const hash = sha256(token);
  const user = await one(db,
    `UPDATE sessions s SET last_seen_at = now() FROM users u
      WHERE s.token_hash = $1 AND u.id = s.user_id AND u.is_active AND s.expires_at > now()
        AND s.last_seen_at > now() - make_interval(mins => $2)
      RETURNING u.*`, [hash, config.sessionIdleMinutes]);
  if (!user) return undefined;
  const roles = await rows(db, `SELECT r.code, r.is_privileged FROM user_roles ur JOIN roles r ON r.code = ur.role_code WHERE ur.user_id = $1`, [user.id]);
  const branches = await rows(db, `SELECT branch_id FROM user_branches WHERE user_id = $1`, [user.id]);
  const grants = await rows(db,
    `SELECT p.module, p.action, p.scope FROM role_permissions p JOIN user_roles ur ON ur.role_code = p.role_code WHERE ur.user_id = $1`, [user.id]);
  const permissions: Record<string, Scope> = {};
  for (const grant of grants) {
    const key = `${grant.module}:${grant.action}`;
    if (!permissions[key] || RANK[grant.scope as Scope] > RANK[permissions[key]]) permissions[key] = grant.scope;
  }
  return {
    id: user.id,
    email: user.email,
    fullName: user.full_name,
    roles: roles.map((r) => r.code),
    branchIds: branches.map((b) => b.branch_id),
    permissions,
    mfaEnabled: user.mfa_enabled,
    mfaSetupRequired: config.requirePrivilegedMfa && !user.mfa_enabled && roles.some((r) => r.is_privileged),
    mustChangePassword: user.must_change_password,
    sessionHash: hash,
  };
}

const PUBLIC = 'public';
const PERMISSION = 'permission';
const SELF_SERVICE = 'self-service';

export const Public = () => SetMetadata(PUBLIC, true);
/** Usable before MFA enrolment or a forced password change is complete. */
export const SelfService = () => SetMetadata(SELF_SERVICE, true);
export const Can = (module: string, action: Action) => applyDecorators(SetMetadata(PERMISSION, `${module}:${action}`));

export const User = createParamDecorator((_data, ctx: ExecutionContext): CurrentUser => ctx.switchToHttp().getRequest().user);

export function cookie(header: string | undefined, name: string): string | undefined {
  return header?.split(';').map((part) => part.trim().split('=')).find(([key]) => key === name)?.[1];
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const request = context.switchToHttp().getRequest();
    // A custom header cannot be sent cross-site without a CORS preflight.
    if (request.method !== 'GET' && request.headers['x-requested-with'] !== 'trendzone') {
      throw new ForbiddenException('Missing request verification header');
    }
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const token = cookie(request.headers.cookie, SESSION_COOKIE);
    const user = token ? await loadUser(pool, token) : undefined;
    if (!user) throw new UnauthorizedException('Sign in to continue');
    request.user = user;

    if (this.reflector.getAllAndOverride<boolean>(SELF_SERVICE, targets)) return true;
    if (user.mfaSetupRequired) throw new ForbiddenException('Set up multi-factor authentication to continue');
    if (user.mustChangePassword) throw new ForbiddenException('Change your temporary password to continue');

    const permission = this.reflector.getAllAndOverride<string>(PERMISSION, targets);
    // Deny by default: every protected route declares a permission.
    if (!permission || !user.permissions[permission]) {
      await audit(pool, user, 'access.denied', 'route', `${request.method} ${request.route?.path}`, 'denied', permission, undefined, {
        ip: request.ip, userAgent: request.headers['user-agent'],
      });
      throw new ForbiddenException('You do not have permission for this action');
    }
    return true;
  }
}

/** SQL predicate limiting rows to the user's scope. `alias` must have branch_id and owner_id. */
export function scopeFilter(user: CurrentUser, module: string, action: Action, alias: string, params: unknown[]): string {
  const scope = user.permissions[`${module}:${action}`];
  if (scope === 'all') return 'TRUE';
  if (!scope) return 'FALSE';
  params.push(user.branchIds);
  let clause = `${alias}.branch_id = ANY($${params.length}::uuid[])`;
  if (scope === 'own') {
    params.push(user.id);
    let mine = `${alias}.owner_id = $${params.length}`;
    if (module === 'sales_orders' && action === 'view') {
      mine = `(${mine} OR EXISTS (SELECT 1 FROM order_assignments a WHERE a.sales_order_id = ${alias}.id AND a.user_id = $${params.length} AND a.removed_at IS NULL))`;
    }
    clause += ` AND ${mine}`;
  }
  return `(${clause})`;
}

interface Scoped {
  branch_id: string;
  owner_id: string;
  /** Sales orders only: staff assigned to work on the record may view it. */
  assignee_ids?: string[];
}

export function allows(user: CurrentUser, module: string, action: Action, record: Scoped): boolean {
  const scope = user.permissions[`${module}:${action}`];
  if (!scope) return false;
  if (scope === 'all') return true;
  if (!user.branchIds.includes(record.branch_id)) return false;
  return scope === 'branch' || record.owner_id === user.id || (action === 'view' && !!record.assignee_ids?.includes(user.id));
}

/** Loads a record the user may act on. Records outside the view scope look like they do not exist. */
export async function findScoped<T extends { branch_id: string; owner_id: string } = any>(
  db: Db, user: CurrentUser, table: string, module: string, action: Action, id: string, lock = false,
): Promise<T> {
  const assignees = table === 'sales_orders'
    ? `, ARRAY(SELECT user_id FROM order_assignments a WHERE a.sales_order_id = ${table}.id AND a.removed_at IS NULL) AS assignee_ids` : '';
  const record = await one<T>(db, `SELECT *${assignees} FROM ${table} WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!record || !allows(user, module, 'view', record)) {
    if (record) await audit(pool, user, `${module}.view`, table, id, 'denied', 'outside record scope');
    throw new NotFoundException('Record not found');
  }
  if (!allows(user, module, action, record)) {
    await audit(pool, user, `${module}.${action}`, table, id, 'denied', 'action not permitted');
    throw new ForbiddenException('You do not have permission for this action');
  }
  return record;
}

export function assertBranch(user: CurrentUser, module: string, action: Action, branchId: string): void {
  if (user.permissions[`${module}:${action}`] !== 'all' && !user.branchIds.includes(branchId)) {
    throw new ForbiddenException('You are not assigned to this branch');
  }
}
