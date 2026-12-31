import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Headers, NotFoundException,
  Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsUUID, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { allows, Can, CurrentUser, findScoped, scopeFilter, sha256, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { amountCell, documentXlsx, PrintableDocument, textCell, toPdf, toXlsx, XLSX_TYPE } from '../common/exports';
import { nextNumber } from '../common/numbering';
import { detectFileType, getFile, putFile, safeFilename } from '../common/storage';
import { DateOnly, Text } from '../common/validation';
import { actionStates, approversFor, currentStep, decisions, requiredSteps } from './approvals';
import { insertLines, LineDto, priceLines, PriceMode, replaceLines, totals } from './pricing';

class OrderTerms {
  @IsOptional() @Text(100) customerPoNumber?: string;
  @IsOptional() @DateOnly() customerPoDate?: string;
  @DateOnly() dueDate: string;
  @Text(500) paymentTerms: string;
  @IsOptional() @Text(4000) specifications?: string;
  @Text(500) deliveryAddress: string;
}
class CreateOrderDto extends OrderTerms {
  /** Convert an accepted quotation; prices and lines are copied from it. */
  @IsOptional() @IsUUID() quotationId?: string;
  @ValidateIf((o) => !o.quotationId) @IsUUID() customerId?: string;
  @ValidateIf((o) => !o.quotationId) @IsIn(['exclusive', 'inclusive']) priceMode?: PriceMode;
  @ValidateIf((o) => !o.quotationId) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LineDto)
  lines?: LineDto[];
}
class UpdateOrderDto extends OrderTerms {
  @IsInt() @Min(1) version: number;
  @IsIn(['exclusive', 'inclusive']) priceMode: PriceMode;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LineDto)
  lines: LineDto[];
}
class VersionDto {
  @IsInt() @Min(1) version: number;
  @IsOptional() @Text(1000) remarks?: string;
}
class AttachmentDto {
  @IsIn(['customer_po', 'supporting']) kind: string;
}
class AssignmentDto {
  @IsUUID() userId: string;
  @Text(100) duty: string;
}
class OwnerDto {
  @IsUUID() ownerId: string;
}
class CommentDto {
  @Text(2000) body: string;
}

const termsRow = (body: OrderTerms) => ({
  customer_po_number: body.customerPoNumber ?? null, customer_po_date: body.customerPoDate ?? null, due_date: body.dueDate,
  payment_terms: body.paymentTerms, specifications: body.specifications ?? null, delivery_address: body.deliveryAddress,
});

const linesOf = (db: Db, orderId: string) =>
  rows(db, `SELECT l.*, p.sku FROM sales_order_lines l JOIN products p ON p.id = l.product_id WHERE sales_order_id = $1 ORDER BY line_no`, [orderId]);

async function timeline(db: Db, user: CurrentUser, order: any, stage: string, remarks?: string, customerVisible = false) {
  const pending = await one(db, `SELECT coalesce(sum(quantity),0) AS quantity FROM sales_order_lines WHERE sales_order_id = $1`, [order.id]);
  await insert(db, 'order_events', {
    sales_order_id: order.id, actor_id: user.id, department: 'Sales', stage, remarks, customer_visible: customerVisible,
    pending_quantity: stage === 'Cancelled' ? '0' : pending.quantity, source_type: 'sales_order', source_id: order.id,
  });
}

async function notify(db: Db, userIds: string[], title: string, orderId: string) {
  for (const userId of new Set(userIds)) await insert(db, 'notifications', { user_id: userId, title, link: `/orders/${orderId}` });
}

/** Keeps the terms as they stood for a revision; the first capture of a revision wins. */
async function snapshot(db: Db, user: CurrentUser, orderId: string) {
  const order = await one(db, `SELECT * FROM sales_orders WHERE id = $1`, [orderId]);
  await db.query(
    `INSERT INTO order_revisions (sales_order_id, revision, snapshot, saved_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [orderId, order.revision, JSON.stringify({ ...order, idempotency_key: undefined, lines: await linesOf(db, orderId) }), user.id]);
}

/** Staff who could work on an order: active users of its branch who may see sales orders. */
const branchStaff = (db: Db, branchId: string) =>
  rows(db,
    `SELECT u.id, u.full_name FROM users u
      WHERE u.is_active AND EXISTS (SELECT 1 FROM user_branches b WHERE b.user_id = u.id AND b.branch_id = $1)
        AND EXISTS (SELECT 1 FROM user_roles r JOIN role_permissions p ON p.role_code = r.role_code
                     WHERE r.user_id = u.id AND p.module = 'sales_orders' AND p.action = 'view')
      ORDER BY u.full_name`, [branchId]);

/** Assigning work and changing ownership is for users whose edit rights go beyond their own records. */
const mayManage = (user: CurrentUser, order: any) =>
  user.permissions['sales_orders:edit'] !== 'own' && allows(user, 'sales_orders', 'edit', order);
const mayComment = (user: CurrentUser, order: any) =>
  allows(user, 'sales_orders', 'edit', order) || allows(user, 'sales_orders', 'approve', order) || !!order.assignee_ids?.includes(user.id);

const stale = () => new ConflictException('This order changed since you opened it. Reload and try again.');

/** Locks the order, checks the caller's view of it is current, and that the action is still permitted. */
async function command(
  user: CurrentUser, id: string, action: 'submit' | 'approve' | 'reject' | 'cancel', body: VersionDto,
  apply: (db: Db, order: any) => Promise<void>,
) {
  const outcome = await tx(async (db) => {
    const order = await findScoped<any>(db, user, 'sales_orders', 'sales_orders', 'view', id, true);
    if (order.version !== body.version) throw stale();
    // Serialises credit exposure checks for concurrent approvals of the same customer.
    await db.query(`SELECT 1 FROM customers WHERE id = $1 FOR UPDATE`, [order.customer_id]);
    const state = (await actionStates(db, user, order))[action];
    if (!state.allowed) return { denied: state.reason! };
    await apply(db, order);
    await db.query(`UPDATE sales_orders SET version = version + 1 WHERE id = $1`, [id]);
    await audit(db, user, `sales_orders.${action}`, 'sales_orders', id, 'success', body.remarks, { revision: order.revision });
    return { denied: undefined };
  });
  if (outcome.denied) {
    // Recorded outside the rolled-back work so refusals stay in the trail.
    await audit(pool, user, `sales_orders.${action}`, 'sales_orders', id, 'denied', outcome.denied);
    throw new ForbiddenException(outcome.denied);
  }
  return { ok: true };
}

const LIST_SQL = `SELECT o.id, o.number, o.status, o.channel, o.due_date, o.total, o.customer_po_number, o.created_at, c.name AS customer_name
  FROM sales_orders o JOIN customers c ON c.id = o.customer_id
 WHERE ($1::text IS NULL OR o.status = $1) AND ($2::text IS NULL OR o.channel = $2)
   AND ($3::text IS NULL OR o.number ILIKE $3 OR o.customer_po_number ILIKE $3 OR c.name ILIKE $3)
   AND ($4::date IS NULL OR o.created_at >= $4::date) AND ($5::date IS NULL OR o.created_at < $5::date + 1)`;

interface Filters { status?: string; channel?: string; q?: string; from?: string; to?: string }

const listOrders = (user: CurrentUser, action: 'view' | 'export', f: Filters) => {
  const params: unknown[] = [f.status || null, f.channel || null, f.q ? `%${f.q}%` : null, f.from || null, f.to || null];
  // Exporting never widens what a user can see.
  const scope = [scopeFilter(user, 'sales_orders', 'view', 'o', params)];
  if (action === 'export') scope.push(scopeFilter(user, 'sales_orders', 'export', 'o', params));
  return rows(pool, `${LIST_SQL} AND ${scope.join(' AND ')} ORDER BY o.created_at DESC`, params);
};

@Controller('sales-orders')
export class SalesOrdersController {
  @Can('sales_orders', 'view')
  @Get()
  list(@User() user: CurrentUser, @Query() filters: Record<string, string>) {
    return listOrders(user, 'view', filters);
  }

  @Can('sales_orders', 'export')
  @Get('export')
  async exportList(@User() user: CurrentUser, @Query() filters: Record<string, string>) {
    const orders = await listOrders(user, 'export', filters);
    const header = ['Order', 'Status', 'Channel', 'Customer', 'Customer PO', 'Due date', 'Total (INR)'];
    const file = await toXlsx([{
      name: 'Sales orders',
      widths: [18, 12, 14, 30, 18, 12, 14],
      rows: [
        header.map((name) => textCell(name, true)),
        ...orders.map((o) => [
          textCell(o.number), textCell(o.status), textCell(o.channel), textCell(o.customer_name),
          textCell(o.customer_po_number ?? ''), textCell(o.due_date), amountCell(o.total),
        ]),
      ],
    }]);
    await audit(pool, user, 'sales_orders.export', 'sales_orders', null, 'success', null, { rows: orders.length, filters });
    return new StreamableFile(file, { type: XLSX_TYPE, disposition: 'attachment; filename="sales-orders.xlsx"' });
  }

  @Can('sales_orders', 'approve')
  @Get('approval-queue')
  async queue(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const orders = await rows(pool,
      `SELECT o.*, c.name AS customer_name FROM sales_orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'submitted' AND ${scopeFilter(user, 'sales_orders', 'approve', 'o', params)} ORDER BY o.submitted_at`, params);
    return Promise.all(orders.map(async ({ idempotency_key: _key, ...order }) => {
      const { step, done, total } = await currentStep(pool, order);
      return { ...order, step: { name: step.name, position: done.length + 1, total }, decision: (await actionStates(pool, user, order)).approve };
    }));
  }

  @Can('sales_orders', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const order = await findScoped<any>(pool, user, 'sales_orders', 'sales_orders', 'view', id);
    const { idempotency_key: _key, approval_steps: steps, ...visible } = order;
    const manage = mayManage(user, order) && order.status !== 'cancelled';
    return {
      ...visible,
      customer: await one(pool, `SELECT id, code, name, gstin, credit_limit, credit_days FROM customers WHERE id = $1`, [order.customer_id]),
      owner_name: (await one(pool, `SELECT full_name FROM users WHERE id = $1`, [order.owner_id])).full_name,
      creator_name: (await one(pool, `SELECT full_name FROM users WHERE id = $1`, [order.created_by])).full_name,
      quotation: order.quotation_id ? await one(pool, `SELECT id, number FROM quotations WHERE id = $1`, [order.quotation_id]) : null,
      // Nothing is dispatched in this phase, so the full quantity is pending unless the order is cancelled.
      lines: (await linesOf(pool, id)).map((line) => ({ ...line, pending_quantity: order.status === 'cancelled' ? '0' : line.quantity })),
      events: await rows(pool,
        `SELECT e.*, u.full_name AS actor FROM order_events e JOIN users u ON u.id = e.actor_id WHERE sales_order_id = $1 ORDER BY e.id`, [id]),
      attachments: await rows(pool,
        `SELECT a.id, a.kind, a.filename, a.mime_type, a.size_bytes, a.uploaded_at, u.full_name AS uploaded_by
           FROM attachments a JOIN users u ON u.id = a.uploaded_by WHERE sales_order_id = $1 ORDER BY a.uploaded_at`, [id]),
      approvalSteps: steps ?? [],
      approvals: await decisions(pool, order),
      revisions: await rows(pool,
        `SELECT r.revision, r.snapshot, r.saved_at, u.full_name AS saved_by FROM order_revisions r JOIN users u ON u.id = r.saved_by
          WHERE sales_order_id = $1 ORDER BY revision DESC`, [id]),
      assignments: await rows(pool,
        `SELECT a.id, a.user_id, a.duty, a.assigned_at, u.full_name FROM order_assignments a JOIN users u ON u.id = a.user_id
          WHERE sales_order_id = $1 AND a.removed_at IS NULL ORDER BY a.assigned_at`, [id]),
      comments: await rows(pool,
        `SELECT c.id, c.body, c.at, u.full_name AS author FROM order_comments c JOIN users u ON u.id = c.author_id
          WHERE sales_order_id = $1 ORDER BY c.id`, [id]),
      handoff: await one(pool, `SELECT id, status, lines, created_at FROM fulfilment_handoffs WHERE sales_order_id = $1`, [id]) ?? null,
      staff: manage ? await branchStaff(pool, order.branch_id) : [],
      canManage: manage,
      canComment: mayComment(user, order),
      canExport: allows(user, 'sales_orders', 'export', order),
      actions: await actionStates(pool, user, order),
    };
  }

  @Can('sales_orders', 'export')
  @Get(':id/export')
  async export(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string) {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const order = await findScoped<any>(pool, user, 'sales_orders', 'sales_orders', 'export', id);
    const customer = await one(pool, `SELECT name, gstin FROM customers WHERE id = $1`, [order.customer_id]);
    const document: PrintableDocument = {
      title: 'Sales order',
      number: order.number,
      fields: [
        ['Customer', customer.name],
        ...(customer.gstin ? [['Customer GSTIN', customer.gstin] as [string, string]] : []),
        ...(order.customer_po_number ? [['Customer PO', order.customer_po_number] as [string, string]] : []),
        ['Status', order.status],
        ['Revision', String(order.revision)],
        ['Delivery due', order.due_date],
        ['Payment terms', order.payment_terms],
        ['Delivery address', order.delivery_address],
      ],
      lines: await linesOf(pool, id),
      totals: order,
      priceMode: order.price_mode,
      notes: order.specifications,
    };
    const file = await (format === 'pdf' ? toPdf(document) : documentXlsx(document));
    await audit(pool, user, 'sales_orders.export', 'sales_orders', id, 'success', null, { format, revision: order.revision });
    return new StreamableFile(file, {
      type: format === 'pdf' ? 'application/pdf' : XLSX_TYPE,
      disposition: `attachment; filename="${order.number}-r${order.revision}.${format}"`,
    });
  }

  @Can('sales_orders', 'create')
  @Post()
  async create(@User() user: CurrentUser, @Body() body: CreateOrderDto, @Headers('idempotency-key') key?: string) {
    if (key && key.length > 100) throw new BadRequestException('Idempotency key is too long');
    return tx(async (db) => {
      if (key) {
        await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`${user.id}:${key}`]);
        const existing = await one(db, `SELECT id, number FROM sales_orders WHERE created_by = $1 AND idempotency_key = $2`, [user.id, key]);
        if (existing) return existing;
      }
      let source: any;
      let lines: any[];
      if (body.quotationId) {
        if (body.lines || body.customerId) throw new BadRequestException('Lines and customer come from the quotation');
        source = await findScoped<any>(db, user, 'quotations', 'quotations', 'view', body.quotationId, true);
        if (source.status === 'converted') {
          const existing = await one(db, `SELECT number FROM sales_orders WHERE quotation_id = $1`, [source.id]);
          throw new BadRequestException(`This quotation is already converted to ${existing.number}`);
        }
        if (source.status !== 'accepted') throw new BadRequestException('Only an accepted quotation can become a sales order');
        lines = await rows(db, `SELECT * FROM quotation_lines WHERE quotation_id = $1 ORDER BY line_no`, [source.id]);
        lines = lines.map(({ id: _id, quotation_id: _parent, ...line }) => line);
      } else {
        const customer = await findScoped<any>(db, user, 'customers', 'customers', 'view', body.customerId!);
        source = { ...customer, customer_id: customer.id, price_mode: body.priceMode };
        lines = await priceLines(db, customer.channel, body.priceMode!, body.lines!);
      }
      if (!allows(user, 'sales_orders', 'create', source)) throw new ForbiddenException('You cannot create orders for this customer');
      const order = await insert(db, 'sales_orders', {
        number: await nextNumber(db, 'sales_order'), quotation_id: body.quotationId,
        quotation_revision: body.quotationId ? source.revision : undefined, customer_id: source.customer_id,
        branch_id: source.branch_id, owner_id: source.owner_id, channel: source.channel, price_mode: source.price_mode,
        ...termsRow(body), ...totals(lines), created_by: user.id, idempotency_key: key,
      });
      await insertLines(db, 'sales_order_lines', 'sales_order_id', order.id, lines);
      if (body.quotationId) await update(db, 'quotations', body.quotationId, { status: 'converted' });
      await timeline(db, user, order, 'Captured');
      await audit(db, user, 'sales_orders.create', 'sales_orders', order.id);
      return { id: order.id, number: order.number };
    });
  }

  /** Any change to submitted terms returns the order to draft, so it needs a fresh review. */
  @Can('sales_orders', 'edit')
  @Put(':id')
  async edit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateOrderDto) {
    return tx(async (db) => {
      const order = await findScoped<any>(db, user, 'sales_orders', 'sales_orders', 'edit', id, true);
      if (order.version !== body.version) throw stale();
      if (!['draft', 'submitted', 'rejected'].includes(order.status)) throw new BadRequestException(`A ${order.status} order cannot be edited`);
      const current = await linesOf(db, id);
      const lines = await priceLines(db, order.channel, body.priceMode, body.lines, current);
      await snapshot(db, user, id);
      await replaceLines(db, 'sales_order_lines', 'sales_order_id', id, lines);
      await update(db, 'sales_orders', id, {
        ...termsRow(body), ...totals(lines), price_mode: body.priceMode, status: 'draft', version: order.version + 1,
        revision: order.revision + 1, revised_by: user.id, submitted_by: null, submitted_at: null, approval_steps: null,
      });
      await timeline(db, user, order, 'Revised', order.status === 'submitted' ? 'Changed after submission; fresh approval required' : undefined);
      const { idempotency_key: _key, ...before } = order;
      await audit(db, user, 'sales_orders.edit', 'sales_orders', id, 'success', null, { before: { order: before, lines: current } });
      return { ok: true };
    });
  }

  @Can('sales_orders', 'submit')
  @Post(':id/submit')
  submit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    return command(user, id, 'submit', body, async (db, order) => {
      const steps = await requiredSteps(db, order);
      const submitted = await update(db, 'sales_orders', id, {
        status: 'submitted', submitted_by: user.id, submitted_at: new Date(), approval_steps: JSON.stringify(steps),
      });
      await snapshot(db, user, id);
      await timeline(db, user, order, 'Submitted for approval', body.remarks);
      const approvers = await approversFor(db, submitted, [user.id, order.created_by]);
      await notify(db, approvers, `${order.number} is waiting for approval`, id);
    });
  }

  @Can('sales_orders', 'approve')
  @Post(':id/approve')
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    return command(user, id, 'approve', body, async (db, order) => {
      const { step, final, done, total } = await currentStep(db, order);
      await insert(db, 'order_approvals', {
        sales_order_id: id, revision: order.revision, step_no: step.stepNo, step_name: step.name,
        actor_id: user.id, decision: 'approved', remarks: body.remarks,
      });
      if (!final) {
        await timeline(db, user, order, `Approval step ${done.length + 1} of ${total} passed: ${step.name}`, body.remarks);
        const next = await approversFor(db, order, [user.id, order.created_by, order.submitted_by, ...done.map((d) => d.actor_id)]);
        await notify(db, next, `${order.number} is waiting for the next approval`, id);
        return;
      }
      await update(db, 'sales_orders', id, {
        status: 'approved', approved_by: user.id, approved_at: new Date(), fulfilment_status: 'awaiting_availability_check',
      });
      const lines = (await linesOf(db, id)).map((l) => ({ lineId: l.id, productId: l.product_id, quantity: l.quantity }));
      await insert(db, 'fulfilment_handoffs', { sales_order_id: id, lines: JSON.stringify(lines), created_by: user.id });
      await timeline(db, user, order, 'Approved', body.remarks, true);
      await notify(db, [order.created_by, order.owner_id], `${order.number} was approved`, id);
    });
  }

  @Can('sales_orders', 'reject')
  @Post(':id/reject')
  reject(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason for rejection');
    return command(user, id, 'reject', body, async (db, order) => {
      const { step } = await currentStep(db, order);
      await insert(db, 'order_approvals', {
        sales_order_id: id, revision: order.revision, step_no: step.stepNo, step_name: step.name,
        actor_id: user.id, decision: 'rejected', remarks: body.remarks,
      });
      await update(db, 'sales_orders', id, { status: 'rejected' });
      await timeline(db, user, order, 'Rejected', body.remarks);
      await notify(db, [order.created_by, order.owner_id], `${order.number} was rejected`, id);
    });
  }

  @Can('sales_orders', 'cancel')
  @Post(':id/cancel')
  cancel(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason for cancellation');
    return command(user, id, 'cancel', body, async (db, order) => {
      await update(db, 'sales_orders', id, { status: 'cancelled', fulfilment_status: 'cancelled' });
      await db.query(`UPDATE fulfilment_handoffs SET status = 'cancelled' WHERE sales_order_id = $1`, [id]);
      await timeline(db, user, order, 'Cancelled', body.remarks, true);
    });
  }

  @Can('sales_orders', 'edit')
  @Post(':id/assignments')
  assign(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: AssignmentDto) {
    return this.managed(user, id, async (db, order) => {
      const assignee = (await branchStaff(db, order.branch_id)).find((s) => s.id === body.userId);
      if (!assignee) throw new BadRequestException('Choose an active user of this branch who can view sales orders');
      const row = await insert(db, 'order_assignments', { sales_order_id: id, user_id: body.userId, duty: body.duty, assigned_by: user.id });
      await timeline(db, user, order, 'Staff assigned', `${assignee.full_name}: ${body.duty}`);
      await notify(db, [body.userId], `You were assigned to ${order.number}`, id);
      await audit(db, user, 'sales_orders.assign', 'sales_orders', id, 'success', null, body);
      return { id: row.id };
    });
  }

  @Can('sales_orders', 'edit')
  @Delete(':id/assignments/:assignmentId')
  unassign(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('assignmentId', ParseUUIDPipe) assignmentId: string) {
    return this.managed(user, id, async (db) => {
      const removed = await one(db,
        `UPDATE order_assignments SET removed_at = now() WHERE id = $1 AND sales_order_id = $2 AND removed_at IS NULL RETURNING *`, [assignmentId, id]);
      if (!removed) throw new NotFoundException('Assignment not found');
      await audit(db, user, 'sales_orders.unassign', 'sales_orders', id, 'success', null, { userId: removed.user_id });
      return { ok: true };
    });
  }

  /** Moves responsibility for the order. The creator, and so the maker-checker rule, is unchanged. */
  @Can('sales_orders', 'edit')
  @Patch(':id/owner')
  reassign(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: OwnerDto) {
    return this.managed(user, id, async (db, order) => {
      const owner = (await branchStaff(db, order.branch_id)).find((s) => s.id === body.ownerId);
      if (!owner) throw new BadRequestException('Choose an active user of this branch who can view sales orders');
      await update(db, 'sales_orders', id, { owner_id: body.ownerId });
      await timeline(db, user, order, 'Owner changed', owner.full_name);
      await audit(db, user, 'sales_orders.reassign', 'sales_orders', id, 'success', null, { from: order.owner_id, to: body.ownerId });
      return { ok: true };
    });
  }

  private managed<T>(user: CurrentUser, id: string, work: (db: Db, order: any) => Promise<T>) {
    return tx(async (db) => {
      const order = await findScoped<any>(db, user, 'sales_orders', 'sales_orders', 'edit', id, true);
      if (!mayManage(user, order)) throw new ForbiddenException('Only a manager can assign staff or change the owner');
      if (order.status === 'cancelled') throw new BadRequestException('The order is cancelled');
      return work(db, order);
    });
  }

  @Can('sales_orders', 'view')
  @Post(':id/comments')
  async comment(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CommentDto) {
    const order = await findScoped<any>(pool, user, 'sales_orders', 'sales_orders', 'view', id);
    if (!mayComment(user, order)) throw new ForbiddenException('You do not have permission to comment on this order');
    return tx(async (db) => {
      await insert(db, 'order_comments', { sales_order_id: id, author_id: user.id, body: body.body });
      await audit(db, user, 'sales_orders.comment', 'sales_orders', id);
      return { ok: true };
    });
  }

  @Can('sales_orders', 'edit')
  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes, files: 1 } }))
  async upload(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: AttachmentDto,
    @UploadedFile() file?: Express.Multer.File) {
    const order = await findScoped<any>(pool, user, 'sales_orders', 'sales_orders', 'edit', id);
    if (order.status === 'cancelled') throw new BadRequestException('The order is cancelled');
    if (!file) throw new BadRequestException('Choose a file');
    const mime = detectFileType(file.originalname, file.buffer);
    if (!mime) throw new BadRequestException('Only genuine PDF, PNG and JPEG files are accepted');
    const storageKey = `sales-orders/${id}/${randomUUID()}`;
    await putFile(storageKey, file.buffer, mime);
    const filename = safeFilename(file.originalname);
    return tx(async (db) => {
      const attachment = await insert(db, 'attachments', {
        sales_order_id: id, kind: body.kind, filename, mime_type: mime, size_bytes: file.size,
        sha256: sha256(file.buffer), storage_key: storageKey, uploaded_by: user.id,
      });
      // An approver looking at the order must reload and see the new document before deciding.
      await db.query(`UPDATE sales_orders SET version = version + 1 WHERE id = $1 AND status = 'submitted'`, [id]);
      await timeline(db, user, order, 'Document attached', filename);
      await audit(db, user, 'attachments.upload', 'sales_orders', id, 'success', null, { attachmentId: attachment.id });
      return { id: attachment.id };
    });
  }

  @Can('sales_orders', 'view')
  @Get(':id/attachments/:attachmentId')
  async download(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string, @Res({ passthrough: true }) response: Response) {
    await findScoped(pool, user, 'sales_orders', 'sales_orders', 'view', id);
    const attachment = await one(pool, `SELECT * FROM attachments WHERE id = $1 AND sales_order_id = $2`, [attachmentId, id]);
    if (!attachment) throw new NotFoundException('File not found');
    const body = await getFile(attachment.storage_key);
    await audit(pool, user, 'attachments.download', 'sales_orders', id, 'success', null, { attachmentId });
    response.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    return new StreamableFile(body, {
      type: attachment.mime_type,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
    });
  }
}
