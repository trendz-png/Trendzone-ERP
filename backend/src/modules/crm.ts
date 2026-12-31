import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { IsEmail, IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { allows, assertBranch, Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { nextNumber } from '../common/numbering';
import { DateOnly, Money, Text } from '../common/validation';

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

class CustomerFields {
  @IsOptional() @Matches(GSTIN, { message: 'gstin is not in GSTIN format' }) gstin?: string;
  @IsOptional() @Text() contactPerson?: string;
  @IsOptional() @Text(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @Text(500) billingAddress?: string;
  @IsOptional() @Text(500) shippingAddress?: string;
  @IsOptional() @Money() creditLimit?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) creditDays?: number;
}
class CustomerDto extends CustomerFields {
  @Text() name: string;
  @Text(30) channel: string;
  @IsUUID() branchId: string;
}
class CustomerUpdateDto extends CustomerFields {
  @IsOptional() @Text() name?: string;
  @IsOptional() @Text(30) channel?: string;
  @IsOptional() @IsUUID() ownerId?: string;
}
class ContactDto {
  @Text() name: string;
  @IsOptional() @Text(100) designation?: string;
  @IsOptional() @Text(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
}
class AddressDto {
  @IsIn(['billing', 'shipping']) kind: string;
  @Text(100) label: string;
  @Text(500) address: string;
  @IsOptional() @Matches(GSTIN, { message: 'gstin is not in GSTIN format' }) gstin?: string;
}
class LeadDto {
  @Text() name: string;
  @Text(30) channel: string;
  @IsUUID() branchId: string;
  @IsOptional() @Text() contactPerson?: string;
  @IsOptional() @Text(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @Text(2000) requirement?: string;
}
class LeadUpdateDto {
  @IsOptional() @IsIn(['new', 'contacted', 'quoted', 'lost']) status?: string;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @Text() name?: string;
  @IsOptional() @Text() contactPerson?: string;
  @IsOptional() @Text(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @Text(2000) requirement?: string;
}
class ActivityDto {
  @IsIn(['note', 'call', 'email', 'meeting', 'follow_up']) kind: string;
  @Text(2000) body: string;
  @IsOptional() @DateOnly() dueOn?: string;
}

const customerRow = (body: CustomerUpdateDto) => ({
  name: body.name, channel: body.channel, gstin: body.gstin, contact_person: body.contactPerson, phone: body.phone,
  email: body.email, billing_address: body.billingAddress, shipping_address: body.shippingAddress,
  credit_limit: body.creditLimit, credit_days: body.creditDays,
});

/** Credit terms are a manager decision: setting them needs branch-wide edit rights or better. */
function assertMayChangeCredit(user: CurrentUser, body: CustomerFields) {
  if ((body.creditLimit !== undefined || body.creditDays !== undefined) && user.permissions['customers:edit'] === 'own') {
    throw new BadRequestException('Credit terms can only be set by a sales manager');
  }
}

const followUpCheck = (body: ActivityDto) => {
  if (body.kind === 'follow_up' && !body.dueOn) throw new BadRequestException('A follow-up needs a due date');
};

/** Active sales users of a branch who can take over a record. */
const salesStaff = (db: Db, branchId: string) =>
  rows(db,
    `SELECT u.id, u.full_name FROM users u JOIN user_branches b ON b.user_id = u.id
      WHERE b.branch_id = $1 AND u.is_active AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code LIKE 'sales_%')
      ORDER BY u.full_name`, [branchId]);

/** Reassignment changes the owner only; who created a record is never rewritten. */
async function assertAssignable(db: Db, user: CurrentUser, permission: string, ownerId: string, branchId: string) {
  if (user.permissions[permission] === 'own') throw new BadRequestException('Only a manager can reassign a record');
  const assignee = await one(db,
    `SELECT 1 FROM users u JOIN user_branches b ON b.user_id = u.id WHERE u.id = $1 AND u.is_active AND b.branch_id = $2`,
    [ownerId, branchId]);
  if (!assignee) throw new BadRequestException('The new owner must be an active user of this branch');
}

async function createCustomer(db: Db, user: CurrentUser, body: CustomerDto) {
  const customer = await insert(db, 'customers', {
    ...customerRow(body), code: await nextNumber(db, 'customer'), branch_id: body.branchId, owner_id: user.id,
  });
  await audit(db, user, 'customers.create', 'customers', customer.id);
  return customer;
}

@Controller('customers')
export class CustomersController {
  @Can('customers', 'view')
  @Get()
  list(@User() user: CurrentUser) {
    const params: unknown[] = [];
    return rows(pool,
      `SELECT c.*, u.full_name AS owner_name,
              (SELECT min(due_on) FROM customer_activities a WHERE a.customer_id = c.id AND a.kind = 'follow_up' AND a.done_at IS NULL) AS next_follow_up
         FROM customers c JOIN users u ON u.id = c.owner_id
        WHERE ${scopeFilter(user, 'customers', 'view', 'c', params)} ORDER BY c.created_at DESC`, params);
  }

  @Can('customers', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const customer = await findScoped(pool, user, 'customers', 'customers', 'view', id);
    const history = async (table: string, module: string) => {
      const params: unknown[] = [id];
      return rows(pool,
        `SELECT id, number, status, total, created_at FROM ${table} t
          WHERE t.customer_id = $1 AND ${scopeFilter(user, module, 'view', 't', params)} ORDER BY created_at DESC`, params);
    };
    return {
      ...customer,
      canEdit: allows(user, 'customers', 'edit', customer),
      canDelete: allows(user, 'customers', 'delete', customer),
      assignees: allows(user, 'customers', 'edit', customer) && user.permissions['customers:edit'] !== 'own'
        ? await salesStaff(pool, customer.branch_id) : [],
      contacts: await rows(pool, `SELECT * FROM customer_contacts WHERE customer_id = $1 ORDER BY name`, [id]),
      addresses: await rows(pool, `SELECT * FROM customer_addresses WHERE customer_id = $1 ORDER BY kind, label`, [id]),
      // Includes what was logged while the customer was still a lead.
      activities: await rows(pool,
        `SELECT a.id, a.kind, a.body, a.due_on, a.done_at, a.created_at, u.full_name AS author, a.source
           FROM (SELECT id, kind, body, due_on, done_at, created_at, created_by, 'customer' AS source FROM customer_activities WHERE customer_id = $1
                 UNION ALL
                 SELECT la.id, la.kind, la.body, la.due_on, la.done_at, la.created_at, la.created_by, 'lead'
                   FROM lead_activities la JOIN leads l ON l.id = la.lead_id WHERE l.customer_id = $1) a
           JOIN users u ON u.id = a.created_by ORDER BY a.created_at DESC`, [id]),
      quotations: await history('quotations', 'quotations'),
      orders: await history('sales_orders', 'sales_orders'),
    };
  }

  @Can('customers', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CustomerDto) {
    assertBranch(user, 'customers', 'create', body.branchId);
    assertMayChangeCredit(user, body);
    return tx((db) => createCustomer(db, user, body));
  }

  @Can('customers', 'edit')
  @Patch(':id')
  update(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CustomerUpdateDto) {
    assertMayChangeCredit(user, body);
    return tx(async (db) => {
      const before = await findScoped<any>(db, user, 'customers', 'customers', 'edit', id, true);
      if (body.ownerId) await assertAssignable(db, user, 'customers:edit', body.ownerId, before.branch_id);
      const data = { ...customerRow(body), owner_id: body.ownerId };
      const customer = await update(db, 'customers', id, data);
      await audit(db, user, 'customers.update', 'customers', id, 'success', null, { before, after: data });
      return customer;
    });
  }

  @Can('customers', 'edit')
  @Post(':id/contacts')
  addContact(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ContactDto) {
    return this.child(user, id, 'customers.contact_add', (db) => insert(db, 'customer_contacts', { ...body, customer_id: id }));
  }

  @Can('customers', 'delete')
  @Delete(':id/contacts/:contactId')
  removeContact(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    return this.removeChild(user, id, 'customer_contacts', contactId);
  }

  @Can('customers', 'edit')
  @Post(':id/addresses')
  addAddress(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: AddressDto) {
    return this.child(user, id, 'customers.address_add', (db) => insert(db, 'customer_addresses', { ...body, customer_id: id }));
  }

  @Can('customers', 'delete')
  @Delete(':id/addresses/:addressId')
  removeAddress(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('addressId', ParseUUIDPipe) addressId: string) {
    return this.removeChild(user, id, 'customer_addresses', addressId);
  }

  @Can('customers', 'edit')
  @Post(':id/activities')
  addActivity(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ActivityDto) {
    followUpCheck(body);
    return this.child(user, id, 'customers.activity', (db) => insert(db, 'customer_activities',
      { customer_id: id, kind: body.kind, body: body.body, due_on: body.dueOn, created_by: user.id }));
  }

  @Can('customers', 'edit')
  @Post(':id/activities/:activityId/done')
  completeActivity(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('activityId', ParseUUIDPipe) activityId: string) {
    return this.child(user, id, 'customers.activity_done', async (db) => {
      const done = await one(db,
        `UPDATE customer_activities SET done_at = now() WHERE id = $1 AND customer_id = $2 AND done_at IS NULL RETURNING *`, [activityId, id]);
      if (!done) throw new NotFoundException('Open follow-up not found');
      return done;
    });
  }

  private child(user: CurrentUser, id: string, action: string, work: (db: Db) => Promise<any>) {
    return tx(async (db) => {
      await findScoped(db, user, 'customers', 'customers', 'edit', id, true);
      const result = await work(db);
      await audit(db, user, action, 'customers', id, 'success', null, result);
      return result;
    });
  }

  private removeChild(user: CurrentUser, id: string, table: string, childId: string) {
    return tx(async (db) => {
      await findScoped(db, user, 'customers', 'customers', 'delete', id, true);
      const removed = await one(db, `DELETE FROM ${table} WHERE id = $1 AND customer_id = $2 RETURNING *`, [childId, id]);
      if (!removed) throw new NotFoundException('Record not found');
      await audit(db, user, `customers.${table}_delete`, 'customers', id, 'success', null, removed);
      return { ok: true };
    });
  }
}

@Controller('leads')
export class LeadsController {
  @Can('leads', 'view')
  @Get()
  list(@User() user: CurrentUser) {
    const params: unknown[] = [];
    return rows(pool,
      `SELECT l.*, u.full_name AS owner_name,
              (SELECT min(due_on) FROM lead_activities a WHERE a.lead_id = l.id AND a.kind = 'follow_up' AND a.done_at IS NULL) AS next_follow_up
         FROM leads l JOIN users u ON u.id = l.owner_id
        WHERE ${scopeFilter(user, 'leads', 'view', 'l', params)} ORDER BY l.created_at DESC`, params);
  }

  @Can('leads', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const lead = await findScoped(pool, user, 'leads', 'leads', 'view', id);
    const activities = await rows(pool,
      `SELECT a.*, u.full_name AS author FROM lead_activities a JOIN users u ON u.id = a.created_by WHERE a.lead_id = $1 ORDER BY a.created_at DESC`, [id]);
    const assignees = user.permissions['leads:edit'] && user.permissions['leads:edit'] !== 'own'
      ? await salesStaff(pool, lead.branch_id) : [];
    return { ...lead, activities, assignees };
  }

  @Can('leads', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: LeadDto) {
    assertBranch(user, 'leads', 'create', body.branchId);
    return tx(async (db) => {
      const lead = await insert(db, 'leads', {
        number: await nextNumber(db, 'lead'), name: body.name, channel: body.channel, branch_id: body.branchId, owner_id: user.id,
        contact_person: body.contactPerson, phone: body.phone, email: body.email, requirement: body.requirement,
      });
      await audit(db, user, 'leads.create', 'leads', lead.id);
      return lead;
    });
  }

  @Can('leads', 'edit')
  @Patch(':id')
  update(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: LeadUpdateDto) {
    return tx(async (db) => {
      const lead = await findScoped<any>(db, user, 'leads', 'leads', 'edit', id, true);
      if (body.ownerId) await assertAssignable(db, user, 'leads:edit', body.ownerId, lead.branch_id);
      const data = {
        status: body.status, owner_id: body.ownerId, name: body.name, contact_person: body.contactPerson,
        phone: body.phone, email: body.email, requirement: body.requirement,
      };
      const saved = await update(db, 'leads', id, data);
      await audit(db, user, 'leads.update', 'leads', id, 'success', null, { before: lead, after: body });
      return saved;
    });
  }

  @Can('leads', 'edit')
  @Post(':id/activities')
  addActivity(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ActivityDto) {
    followUpCheck(body);
    return tx(async (db) => {
      await findScoped(db, user, 'leads', 'leads', 'edit', id, true);
      const activity = await insert(db, 'lead_activities', { lead_id: id, kind: body.kind, body: body.body, due_on: body.dueOn, created_by: user.id });
      await audit(db, user, 'leads.activity', 'leads', id);
      return activity;
    });
  }

  @Can('leads', 'edit')
  @Post(':id/activities/:activityId/done')
  completeActivity(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('activityId', ParseUUIDPipe) activityId: string) {
    return tx(async (db) => {
      await findScoped(db, user, 'leads', 'leads', 'edit', id, true);
      const done = await one(db, `UPDATE lead_activities SET done_at = now() WHERE id = $1 AND lead_id = $2 AND done_at IS NULL RETURNING *`, [activityId, id]);
      if (!done) throw new NotFoundException('Open follow-up not found');
      await audit(db, user, 'leads.activity_done', 'leads', id);
      return done;
    });
  }

  @Can('customers', 'create')
  @Post(':id/convert')
  convert(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const lead = await findScoped<any>(db, user, 'leads', 'leads', 'edit', id, true);
      if (lead.customer_id) throw new BadRequestException('This lead has already been converted');
      const customer = await createCustomer(db, user, {
        name: lead.name, channel: lead.channel, branchId: lead.branch_id,
        contactPerson: lead.contact_person ?? undefined, phone: lead.phone ?? undefined, email: lead.email ?? undefined,
      });
      // The customer stays with the lead owner, even when a manager converts it.
      await update(db, 'customers', customer.id, { owner_id: lead.owner_id });
      await update(db, 'leads', id, { status: 'converted', customer_id: customer.id });
      await audit(db, user, 'leads.convert', 'leads', id, 'success', null, { customerId: customer.id });
      return { customerId: customer.id };
    });
  }
}
