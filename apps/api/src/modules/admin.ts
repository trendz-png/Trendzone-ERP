import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe,
  ParseUUIDPipe, Patch, Post, Put, Query,
} from '@nestjs/common';
import { ArrayNotEmpty, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Can, CurrentUser, User } from '../common/access';
import { audit } from '../common/audit';
import { hashPassword } from '../common/crypto';
import { insert, one, pool, rows, tx, Db, update } from '../common/db';
import { Money, Percent, Text } from '../common/validation';

const MODULES = ['admin', 'audit', 'masters', 'customers', 'leads', 'quotations', 'sales_orders'];
const ACTIONS = ['view', 'create', 'edit', 'submit', 'approve', 'reject', 'cancel', 'export', 'delete'];

class StaffFields {
  @IsOptional() @Text(30) employeeCode?: string;
  @IsOptional() @Text(100) designation?: string;
  @IsOptional() @Text(30) phone?: string;
}
class UserDto extends StaffFields {
  @IsEmail() email: string;
  @Text() fullName: string;
  @IsString() @MinLength(12) @MaxLength(200) temporaryPassword: string;
  @IsArray() @ArrayNotEmpty() @IsString({ each: true }) roles: string[];
  @IsArray() @IsUUID('4', { each: true }) branchIds: string[];
}
class UserUpdateDto extends StaffFields {
  @IsOptional() @Text() fullName?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MinLength(12) @MaxLength(200) temporaryPassword?: string;
  @IsOptional() @IsArray() @ArrayNotEmpty() @IsString({ each: true }) roles?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) branchIds?: string[];
  /** For a lost authenticator or lost encryption key; the user enrols again. */
  @IsOptional() @IsBoolean() resetMfa?: boolean;
}
class RoleDto {
  @Matches(/^[a-z][a-z0-9_]{2,40}$/, { message: 'code must be lower-case letters, digits and underscores' }) code: string;
  @Text(100) name: string;
  @IsOptional() @IsBoolean() isPrivileged?: boolean;
}
class RoleUpdateDto {
  @IsOptional() @Text(100) name?: string;
  @IsOptional() @IsBoolean() isPrivileged?: boolean;
}
class PermissionDto {
  @IsIn(MODULES) module: string;
  @IsIn(ACTIONS) action: string;
  /** Omit to revoke the grant. */
  @IsOptional() @IsIn(['own', 'branch', 'all']) scope?: string;
}
class ApprovalRuleDto {
  @IsIn(['sales_order']) docType: string;
  @Text() roleCode: string;
  /** Omit for no amount ceiling. */
  @IsOptional() @Money() maxAmount?: string;
  @Percent() maxDiscountPct: string;
}
class ApprovalStepDto {
  @IsInt() @Min(1) @Max(9) stepNo: number;
  @Text(100) name: string;
  @IsOptional() @Text() roleCode?: string;
  @IsOptional() @Money() minAmount?: string;
  @IsOptional() @Percent() minDiscountPct?: string;
  @IsOptional() @IsBoolean() requiresFullAuthority?: boolean;
}
class NumberingDto {
  @Matches(/^[A-Z0-9][A-Z0-9-]{0,9}$/, { message: 'prefix must be up to 10 capital letters, digits or hyphens' }) prefix: string;
  @IsInt() @Min(3) @Max(10) padding: number;
}

async function assignRoles(db: Db, userId: string, roles: string[]) {
  await db.query(`DELETE FROM user_roles WHERE user_id = $1`, [userId]);
  for (const role of new Set(roles)) await insert(db, 'user_roles', { user_id: userId, role_code: role });
}
async function assignBranches(db: Db, userId: string, branchIds: string[]) {
  await db.query(`DELETE FROM user_branches WHERE user_id = $1`, [userId]);
  for (const branchId of new Set(branchIds)) await insert(db, 'user_branches', { user_id: userId, branch_id: branchId });
}
const access = (db: Db, userId: string) =>
  one(db,
    `SELECT is_active AS "isActive", full_name AS "fullName",
            ARRAY(SELECT role_code FROM user_roles WHERE user_id = u.id ORDER BY 1) AS roles,
            ARRAY(SELECT branch_id FROM user_branches WHERE user_id = u.id ORDER BY 1) AS "branchIds"
       FROM users u WHERE u.id = $1 FOR UPDATE`, [userId]);

function assertNotOwnRole(actor: CurrentUser, role: string) {
  if (actor.roles.includes(role)) throw new BadRequestException('Another administrator must change your own role');
}

@Controller('admin')
export class AdminController {
  @Can('admin', 'view')
  @Get('users')
  users() {
    return rows(pool,
      `SELECT u.id, u.email, u.full_name, u.is_active, u.mfa_enabled, u.employee_code, u.designation, u.phone,
              ARRAY(SELECT role_code FROM user_roles WHERE user_id = u.id ORDER BY 1) AS roles,
              ARRAY(SELECT branch_id FROM user_branches WHERE user_id = u.id) AS branch_ids
         FROM users u ORDER BY u.full_name`);
  }

  @Can('admin', 'create')
  @Post('users')
  async createUser(@User() actor: CurrentUser, @Body() body: UserDto) {
    const hash = await hashPassword(body.temporaryPassword);
    return tx(async (db) => {
      const user = await insert(db, 'users', {
        email: body.email, full_name: body.fullName, password_hash: hash, must_change_password: true,
        employee_code: body.employeeCode, designation: body.designation, phone: body.phone,
      });
      await assignRoles(db, user.id, body.roles);
      await assignBranches(db, user.id, body.branchIds);
      await audit(db, actor, 'user.create', 'user', user.id, 'success', null, { roles: body.roles, branchIds: body.branchIds });
      return { id: user.id };
    });
  }

  @Can('admin', 'edit')
  @Patch('users/:id')
  async updateUser(@User() actor: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UserUpdateDto) {
    if (id === actor.id) throw new BadRequestException('Another administrator must change your own access');
    const hash = body.temporaryPassword ? await hashPassword(body.temporaryPassword) : undefined;
    await tx(async (db) => {
      const before = await access(db, id);
      if (!before) throw new NotFoundException('User not found');
      await update(db, 'users', id, {
        full_name: body.fullName, is_active: body.isActive, employee_code: body.employeeCode,
        designation: body.designation, phone: body.phone,
      });
      if (hash) await db.query(`UPDATE users SET password_hash = $2, must_change_password = true, failed_attempts = 0, locked_until = NULL WHERE id = $1`, [id, hash]);
      if (body.resetMfa) await db.query(`UPDATE users SET mfa_secret = NULL, mfa_enabled = false, mfa_last_step = NULL WHERE id = $1`, [id]);
      if (body.roles) await assignRoles(db, id, body.roles);
      if (body.branchIds) await assignBranches(db, id, body.branchIds);
      await db.query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
      await audit(db, actor, 'user.update', 'user', id, 'success', null,
        { before, after: await access(db, id), passwordReset: !!hash, mfaReset: !!body.resetMfa });
    });
    return { ok: true };
  }

  @Can('admin', 'view')
  @Get('roles')
  async roles() {
    return {
      modules: MODULES,
      actions: ACTIONS,
      roles: await rows(pool, `SELECT r.*, (SELECT count(*)::int FROM user_roles u WHERE u.role_code = r.code) AS user_count FROM roles r ORDER BY name`),
      permissions: await rows(pool, `SELECT * FROM role_permissions ORDER BY role_code, module, action`),
    };
  }

  @Can('admin', 'create')
  @Post('roles')
  createRole(@User() actor: CurrentUser, @Body() body: RoleDto) {
    return tx(async (db) => {
      await insert(db, 'roles', { code: body.code, name: body.name, is_privileged: body.isPrivileged ?? false });
      await audit(db, actor, 'role.create', 'role', body.code, 'success', null, body);
      return { code: body.code };
    });
  }

  @Can('admin', 'edit')
  @Patch('roles/:role')
  updateRole(@User() actor: CurrentUser, @Param('role') role: string, @Body() body: RoleUpdateDto) {
    assertNotOwnRole(actor, role);
    return tx(async (db) => {
      const before = await one(db, `SELECT * FROM roles WHERE code = $1 FOR UPDATE`, [role]);
      if (!before) throw new NotFoundException('Role not found');
      await db.query(`UPDATE roles SET name = coalesce($2, name), is_privileged = coalesce($3, is_privileged) WHERE code = $1`,
        [role, body.name ?? null, body.isPrivileged ?? null]);
      await audit(db, actor, 'role.update', 'role', role, 'success', null, { before, after: body });
      return { ok: true };
    });
  }

  @Can('admin', 'delete')
  @Delete('roles/:role')
  deleteRole(@User() actor: CurrentUser, @Param('role') role: string) {
    return tx(async (db) => {
      const found = await one(db, `SELECT * FROM roles WHERE code = $1 FOR UPDATE`, [role]);
      if (!found) throw new NotFoundException('Role not found');
      if (found.is_system) throw new BadRequestException('Built-in roles cannot be deleted; revoke their grants instead');
      if (await one(db, `SELECT 1 FROM user_roles WHERE role_code = $1`, [role])) throw new ConflictException('Remove this role from all users first');
      await db.query(`DELETE FROM approval_rules WHERE role_code = $1`, [role]);
      await db.query(`DELETE FROM roles WHERE code = $1`, [role]);
      await audit(db, actor, 'role.delete', 'role', role, 'success', null, found);
      return { ok: true };
    });
  }

  @Can('admin', 'edit')
  @Put('roles/:role/permissions')
  async setPermission(@User() actor: CurrentUser, @Param('role') role: string, @Body() body: PermissionDto) {
    assertNotOwnRole(actor, role);
    await tx(async (db) => {
      const before = await one(db, `SELECT scope FROM role_permissions WHERE role_code = $1 AND module = $2 AND action = $3`, [role, body.module, body.action]);
      if (body.scope) {
        await db.query(
          `INSERT INTO role_permissions (role_code, module, action, scope) VALUES ($1,$2,$3,$4)
           ON CONFLICT (role_code, module, action) DO UPDATE SET scope = excluded.scope`, [role, body.module, body.action, body.scope]);
      } else {
        await db.query(`DELETE FROM role_permissions WHERE role_code = $1 AND module = $2 AND action = $3`, [role, body.module, body.action]);
      }
      await audit(db, actor, 'role.permission', 'role', role, 'success', null, { ...body, previousScope: before?.scope ?? null });
    });
    return { ok: true };
  }

  @Can('admin', 'view')
  @Get('approval-rules')
  approvalRules() {
    return rows(pool, `SELECT * FROM approval_rules WHERE is_active ORDER BY doc_type, role_code`);
  }

  @Can('admin', 'edit')
  @Put('approval-rules')
  async saveRule(@User() actor: CurrentUser, @Body() body: ApprovalRuleDto) {
    assertNotOwnRole(actor, body.roleCode);
    return tx(async (db) => {
      const rule = await one(db,
        `INSERT INTO approval_rules (doc_type, role_code, max_amount, max_discount_pct) VALUES ($1,$2,$3,$4)
         ON CONFLICT (doc_type, role_code) DO UPDATE SET max_amount = excluded.max_amount, max_discount_pct = excluded.max_discount_pct, is_active = true
         RETURNING *`, [body.docType, body.roleCode, body.maxAmount ?? null, body.maxDiscountPct]);
      await audit(db, actor, 'approval_rule.save', 'approval_rule', rule.id, 'success', null, body);
      return rule;
    });
  }

  @Can('admin', 'delete')
  @Delete('approval-rules/:id')
  async deleteRule(@User() actor: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    await tx(async (db) => {
      await db.query(`UPDATE approval_rules SET is_active = false WHERE id = $1`, [id]);
      await audit(db, actor, 'approval_rule.disable', 'approval_rule', id);
    });
    return { ok: true };
  }

  @Can('admin', 'view')
  @Get('approval-steps')
  approvalSteps() {
    return rows(pool, `SELECT * FROM approval_steps ORDER BY doc_type, step_no`);
  }

  /** Applies to orders submitted afterwards; orders already waiting keep the steps captured at submission. */
  @Can('admin', 'edit')
  @Put('approval-steps')
  saveStep(@User() actor: CurrentUser, @Body() body: ApprovalStepDto) {
    return tx(async (db) => {
      await db.query(
        `INSERT INTO approval_steps (doc_type, step_no, name, role_code, min_amount, min_discount_pct, requires_full_authority)
         VALUES ('sales_order',$1,$2,$3,$4,$5,$6)
         ON CONFLICT (doc_type, step_no) DO UPDATE SET name = excluded.name, role_code = excluded.role_code, min_amount = excluded.min_amount,
           min_discount_pct = excluded.min_discount_pct, requires_full_authority = excluded.requires_full_authority`,
        [body.stepNo, body.name, body.roleCode ?? null, body.minAmount ?? '0', body.minDiscountPct ?? '0', body.requiresFullAuthority ?? true]);
      await audit(db, actor, 'approval_step.save', 'approval_step', String(body.stepNo), 'success', null, body);
      return { ok: true };
    });
  }

  @Can('admin', 'delete')
  @Delete('approval-steps/:stepNo')
  deleteStep(@User() actor: CurrentUser, @Param('stepNo', ParseIntPipe) stepNo: number) {
    return tx(async (db) => {
      await db.query(`DELETE FROM approval_steps WHERE doc_type = 'sales_order' AND step_no = $1`, [stepNo]);
      await audit(db, actor, 'approval_step.delete', 'approval_step', String(stepNo));
      return { ok: true };
    });
  }

  @Can('admin', 'view')
  @Get('numbering')
  numbering() {
    return rows(pool, `SELECT * FROM numbering_rules ORDER BY doc_type`);
  }

  @Can('admin', 'edit')
  @Put('numbering/:docType')
  saveNumbering(@User() actor: CurrentUser, @Param('docType') docType: string, @Body() body: NumberingDto) {
    return tx(async (db) => {
      const before = await one(db, `SELECT * FROM numbering_rules WHERE doc_type = $1 FOR UPDATE`, [docType]);
      if (!before) throw new NotFoundException('Numbering rule not found');
      await db.query(`UPDATE numbering_rules SET prefix = $2, padding = $3 WHERE doc_type = $1`, [docType, body.prefix, body.padding]);
      await audit(db, actor, 'numbering.save', 'numbering_rule', docType, 'success', null, { before, after: body });
      return { ok: true };
    });
  }

  @Can('audit', 'view')
  @Get('audit')
  auditTrail(@Query('entityId') entityId?: string, @Query('outcome') outcome?: string) {
    return rows(pool,
      `SELECT * FROM audit_events WHERE ($1::text IS NULL OR entity_id = $1) AND ($2::text IS NULL OR outcome = $2)
        ORDER BY id DESC LIMIT 300`, [entityId || null, outcome || null]);
  }
}
