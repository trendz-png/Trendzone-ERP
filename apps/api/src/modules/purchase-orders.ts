/** PUR-03 and PUR-04: supplier purchase orders with limits, maker-checker, revisions, split orders and partial receipt tracking. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, Param, ParseUUIDPipe,
  Post, Put, Query, StreamableFile,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsUUID, Min, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { allows, Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { documentXlsx, PrintableDocument, toPdf, XLSX_TYPE, tableXlsx } from '../common/exports';
import { refreshRequisition } from '../common/ledger';
import { nextNumber } from '../common/numbering';
import { DateOnly, Money, Quantity, Text } from '../common/validation';
import { docEvent, mayBranch, notifyUsers, notifyWith, once, setting, usersWith } from '../common/workflow';
import { lineAmounts, replaceLines } from './pricing';

const D = (value: Decimal.Value) => new Decimal(value);

export class PoLineDto {
  @IsOptional() @IsUUID() id?: string;
  @IsUUID() productId: string;
  @Quantity() quantity: string;
  @Money() unitPrice: string;
  @IsOptional() @DateOnly() deliveryDate?: string;
  /** Links the line to the requisition it serves; the allocation history keeps the link. */
  @IsOptional() @IsUUID() requisitionLineId?: string;
  @IsOptional() @Text(500) description?: string;
}
class PoTermsDto {
  @IsOptional() @Text(300) paymentTerms?: string;
  @IsOptional() @IsInt() @Min(0) creditDays?: number;
  @IsOptional() @Text(1000) deliveryTerms?: string;
  @IsOptional() @Text(2000) notes?: string;
  @IsOptional() @Money() freightCharges?: string;
  @IsOptional() @Money() otherCharges?: string;
}
class CreatePoDto extends PoTermsDto {
  @IsUUID() supplierId: string;
  @IsUUID() warehouseId: string;
  @IsOptional() @Text(1000) directReason?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PoLineDto) lines: PoLineDto[];
}
class UpdatePoDto extends PoTermsDto {
  @IsInt() @Min(1) version: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PoLineDto) lines: PoLineDto[];
}
class VersionDto {
  @IsInt() @Min(1) version: number;
  @IsOptional() @Text(1000) remarks?: string;
}

const unordered = (db: Db, requisitionLineId: string) =>
  one(db,
    `SELECT l.*, r.branch_id, r.status AS requisition_status,
            l.quantity - l.cancelled_qty - coalesce((SELECT sum(a.quantity - a.cancelled_qty) FROM po_line_allocations a WHERE a.requisition_line_id = l.id), 0) AS unordered_qty
       FROM purchase_requisition_lines l JOIN purchase_requisitions r ON r.id = l.requisition_id WHERE l.id = $1 FOR UPDATE OF l`, [requisitionLineId]);

/** Prices lines with the product's current tax category; an existing line keeps the tax rate it was saved with. */
async function priceOrderLines(db: Db, lines: PoLineDto[], existing: any[] = []) {
  const priced = [];
  for (const [index, line] of lines.entries()) {
    const kept = existing.find((old) => old.id === line.id && old.product_id === line.productId);
    if (line.id && !existing.some((old) => old.id === line.id)) throw new BadRequestException('A line does not belong to this order');
    const product = await one(db,
      `SELECT p.*, t.gst_rate FROM products p JOIN tax_categories t ON t.id = p.tax_category_id WHERE p.id = $1 AND (p.is_active OR $2)`, [line.productId, !!kept]);
    if (!product) throw new BadRequestException(`Line ${index + 1}: the item is not available`);
    const taxRate = kept?.tax_rate ?? product.gst_rate;
    const amounts = lineAmounts(line.quantity, line.unitPrice, '0', taxRate, 'exclusive');
    priced.push({
      id: line.id, line_no: index + 1, product_id: product.id, description: line.description ?? kept?.description ?? product.name,
      quantity: line.quantity, unit_price: line.unitPrice, tax_category_id: kept?.tax_category_id ?? product.tax_category_id, tax_rate: taxRate,
      net_amount: amounts.net, tax_amount: amounts.tax, total_amount: amounts.total, delivery_date: line.deliveryDate ?? null,
    });
  }
  return priced;
}

function orderTotals(lines: { net_amount: string; tax_amount: string; total_amount: string }[], freight?: string, other?: string) {
  const sum = (key: 'net_amount' | 'tax_amount' | 'total_amount') => lines.reduce((total, line) => total.plus(line[key]), D(0));
  return {
    subtotal: sum('net_amount').toFixed(2), tax_total: sum('tax_amount').toFixed(2),
    total: sum('total_amount').plus(freight ?? 0).plus(other ?? 0).toFixed(2),
  };
}

async function assertSupplierUsable(db: Db, supplierId: string) {
  const supplier = await one(db, `SELECT * FROM suppliers WHERE id = $1`, [supplierId]);
  if (!supplier) throw new BadRequestException('Supplier not found');
  if (!supplier.is_active || supplier.approval_status !== 'approved') throw new BadRequestException(`${supplier.name} is not an approved supplier`);
  return supplier;
}

export interface NewPo {
  supplierId: string;
  warehouseId: string;
  rfqId?: string | null;
  source: 'rfq' | 'direct';
  directReason?: string | null;
  paymentTerms?: string | null;
  creditDays?: number;
  deliveryTerms?: string | null;
  notes?: string | null;
  freightCharges?: string;
  otherCharges?: string;
  lines: PoLineDto[];
}

/** Creates a draft purchase order and the allocations that tie its lines to requisitions. */
export async function createPurchaseOrder(db: Db, user: CurrentUser, input: NewPo) {
  const supplier = await assertSupplierUsable(db, input.supplierId);
  const warehouse = await one(db, `SELECT * FROM warehouses WHERE id = $1 AND is_active`, [input.warehouseId]);
  if (!warehouse) throw new BadRequestException('Choose an active delivery warehouse');
  if (!mayBranch(user, 'purchase_orders', 'create', warehouse.branch_id)) throw new ForbiddenException('You cannot create purchase orders for this branch');
  const priced = await priceOrderLines(db, input.lines);
  const totals = orderTotals(priced, input.freightCharges, input.otherCharges);
  const po = await insert(db, 'purchase_orders', {
    number: await nextNumber(db, 'purchase_order'), supplier_id: supplier.id, branch_id: warehouse.branch_id, owner_id: user.id, warehouse_id: warehouse.id,
    rfq_id: input.rfqId ?? null, source: input.source, direct_reason: input.directReason ?? null, payment_terms: input.paymentTerms ?? supplier.payment_terms,
    credit_days: input.creditDays ?? supplier.credit_days, delivery_terms: input.deliveryTerms ?? null, notes: input.notes ?? null,
    freight_charges: input.freightCharges ?? '0', other_charges: input.otherCharges ?? '0', ...totals, created_by: user.id,
  });
  for (const [index, line] of priced.entries()) {
    const row = await insert(db, 'purchase_order_lines', { ...line, id: undefined, purchase_order_id: po.id });
    const requisitionLineId = input.lines[index].requisitionLineId;
    if (requisitionLineId) {
      const source = await unordered(db, requisitionLineId);
      if (!source || source.branch_id !== warehouse.branch_id) throw new BadRequestException(`Line ${index + 1}: the requisition belongs to another branch`);
      if (source.product_id !== line.product_id) throw new BadRequestException(`Line ${index + 1}: the requisition is for a different item`);
      const room = D(source.unordered_qty);
      if (room.lte(0)) throw new ConflictException(`Line ${index + 1}: the requisition quantity has already been ordered`);
      await insert(db, 'po_line_allocations', { po_line_id: row.id, requisition_line_id: requisitionLineId, quantity: Decimal.min(room, line.quantity).toFixed(3) });
      await refreshRequisition(db, source.requisition_id);
    }
  }
  await docEvent(db, 'purchase_order', po.id, user, 'Draft created', input.source === 'rfq' ? 'From an RFQ award' : input.directReason);
  await audit(db, user, 'purchase_orders.create', 'purchase_orders', po.id, 'success', null, { source: input.source, supplier: supplier.code });
  return { id: po.id, number: po.number };
}

async function authorityProblem(db: Db, user: CurrentUser, po: any): Promise<string | undefined> {
  const rules = await rows(db, `SELECT * FROM approval_rules WHERE doc_type = 'purchase_order' AND is_active AND role_code = ANY($1)`, [user.roles]);
  if (!rules.length) return 'No purchase approval limit is configured for your role';
  const fits = rules.some((rule) => rule.max_amount === null || D(po.total).lte(rule.max_amount));
  return fits ? undefined : `The order value ${po.total} is above your approval limit`;
}

type ActionState = { allowed: boolean; reason?: string };

export async function poActions(db: Db, user: CurrentUser, po: any): Promise<Record<string, ActionState>> {
  const gate = (permission: 'edit' | 'submit' | 'approve' | 'reject' | 'cancel' | 'export', statuses: string[]): ActionState => {
    if (!allows(user, 'purchase_orders', permission, po)) return { allowed: false, reason: 'You do not have permission' };
    if (!statuses.includes(po.status)) return { allowed: false, reason: `Not available while the order is ${po.status.replace(/_/g, ' ')}` };
    return { allowed: true };
  };
  const received = D((await one(db, `SELECT coalesce(sum(received_qty),0) AS quantity FROM purchase_order_lines WHERE purchase_order_id = $1`, [po.id])).quantity);
  const states: Record<string, ActionState> = {
    edit: gate('edit', ['draft', 'submitted', 'rejected']),
    submit: gate('submit', ['draft']),
    approve: gate('approve', ['submitted']),
    reject: gate('reject', ['submitted']),
    cancel: gate('cancel', ['draft', 'submitted', 'approved', 'rejected', 'issued']),
    close: gate('cancel', ['issued', 'partially_received']),
    issue: allows(user, 'purchase_orders', 'submit', po)
      ? (po.status === 'approved' ? { allowed: true } : { allowed: false, reason: po.status === 'issued' ? 'Already issued' : 'Only an approved order can be issued' })
      : { allowed: false, reason: 'You do not have permission' },
    export: gate('export', ['draft', 'submitted', 'approved', 'rejected', 'issued', 'partially_received', 'received', 'closed']),
  };
  if (states.cancel.allowed && received.gt(0)) states.cancel = { allowed: false, reason: 'Goods have been received; close the order to cancel the balance' };
  if (states.close.allowed && received.isZero()) states.close = { allowed: false, reason: 'Nothing has been received; cancel the order instead' };
  const block = (state: ActionState, reason?: string) => {
    if (state.allowed && reason) Object.assign(state, { allowed: false, reason });
  };
  if (states.approve.allowed || states.reject.allowed) {
    let reason: string | undefined;
    if (user.id === po.created_by || user.id === po.submitted_by) reason = 'You cannot approve or reject an order you created or submitted';
    else if (user.id === po.revised_by) reason = 'You cannot approve or reject terms you last revised';
    else reason = await authorityProblem(db, user, po);
    block(states.approve, reason);
    block(states.reject, reason);
    if (states.approve.allowed) {
      const supplier = await one(db, `SELECT approval_status, is_active FROM suppliers WHERE id = $1`, [po.supplier_id]);
      block(states.approve, supplier.approval_status !== 'approved' || !supplier.is_active ? 'The supplier is no longer approved' : undefined);
    }
  }
  if (states.submit.allowed) {
    const supplier = await one(db, `SELECT approval_status, is_active FROM suppliers WHERE id = $1`, [po.supplier_id]);
    block(states.submit, supplier.approval_status !== 'approved' || !supplier.is_active ? 'The supplier is not approved' : undefined);
  }
  return states;
}

const linesOf = (db: Db, id: string) =>
  rows(db,
    `SELECT l.*, p.sku, p.unit_code, l.received_qty - l.accepted_qty - l.rejected_qty AS pending_qc_qty,
            greatest(l.quantity - l.cancelled_qty - l.accepted_qty - (l.received_qty - l.accepted_qty - l.rejected_qty), 0) AS outstanding_qty,
            (SELECT coalesce(sum(il.quantity),0) FROM supplier_invoice_lines il JOIN supplier_invoices i ON i.id = il.invoice_id
              WHERE il.po_line_id = l.id AND i.status IN ('matched','exception','authorized','authorized_exception')) AS invoiced_qty
       FROM purchase_order_lines l JOIN products p ON p.id = l.product_id WHERE l.purchase_order_id = $1 ORDER BY l.line_no`, [id]);

async function snapshot(db: Db, user: CurrentUser, poId: string) {
  const po = await one(db, `SELECT * FROM purchase_orders WHERE id = $1`, [poId]);
  await db.query(`INSERT INTO po_revisions (purchase_order_id, revision, snapshot, saved_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [poId, po.revision, JSON.stringify({ ...po, lines: await linesOf(db, poId) }), user.id]);
}

const stale = () => new ConflictException('This order changed since you opened it. Reload and try again.');

/** Locks the order, checks the caller's copy is current and the action is still allowed, then applies it. */
async function command(user: CurrentUser, id: string, action: 'submit' | 'approve' | 'reject' | 'cancel' | 'issue' | 'close', body: VersionDto, apply: (db: Db, po: any) => Promise<void>) {
  const outcome = await tx(async (db) => {
    const po = await findScoped<any>(db, user, 'purchase_orders', 'purchase_orders', 'view', id, true);
    if (po.version !== body.version) throw stale();
    const state = (await poActions(db, user, po))[action];
    if (!state.allowed) return { denied: state.reason! };
    await apply(db, po);
    await db.query(`UPDATE purchase_orders SET version = version + 1 WHERE id = $1`, [id]);
    await audit(db, user, `purchase_orders.${action}`, 'purchase_orders', id, 'success', body.remarks, { revision: po.revision });
    return { denied: undefined };
  });
  if (outcome.denied) {
    await audit(pool, user, `purchase_orders.${action}`, 'purchase_orders', id, 'denied', outcome.denied);
    throw new ForbiddenException(outcome.denied);
  }
  return { ok: true };
}

/** The unreceived balance of each line is cancelled, and the requisition quantity it served becomes open again. */
async function cancelBalance(db: Db, poId: string) {
  const touched = new Set<string>();
  for (const line of await linesOf(db, poId)) {
    const balance = D(line.outstanding_qty);
    if (balance.lte(0)) continue;
    await db.query(`UPDATE purchase_order_lines SET cancelled_qty = cancelled_qty + $2 WHERE id = $1`, [line.id, balance.toFixed(3)]);
    let toCancel = balance;
    for (const allocation of await rows(db, `SELECT * FROM po_line_allocations WHERE po_line_id = $1 AND quantity - cancelled_qty - reserved_qty > 0 ORDER BY id DESC FOR UPDATE`, [line.id])) {
      if (toCancel.lte(0)) break;
      const take = Decimal.min(toCancel, D(allocation.quantity).minus(allocation.cancelled_qty).minus(allocation.reserved_qty));
      await db.query(`UPDATE po_line_allocations SET cancelled_qty = cancelled_qty + $2 WHERE id = $1`, [allocation.id, take.toFixed(3)]);
      toCancel = toCancel.minus(take);
      touched.add(allocation.requisition_line_id);
    }
  }
  for (const lineId of touched) {
    const requisition = await one(db, `SELECT requisition_id FROM purchase_requisition_lines WHERE id = $1`, [lineId]);
    await refreshRequisition(db, requisition.requisition_id);
  }
}

export const PO_LIST_SQL = `SELECT po.id, po.number, po.status, po.total, po.created_at, po.branch_id, po.owner_id, po.source, s.name AS supplier_name, s.code AS supplier_code,
    w.code AS warehouse_code, po.approved_at, po.issued_at,
    (SELECT coalesce(sum(greatest(l.quantity - l.cancelled_qty - l.accepted_qty - (l.received_qty - l.accepted_qty - l.rejected_qty), 0)),0) FROM purchase_order_lines l WHERE l.purchase_order_id = po.id) AS outstanding_qty
  FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id JOIN warehouses w ON w.id = po.warehouse_id
 WHERE ($1::text IS NULL OR po.status = $1) AND ($2::uuid IS NULL OR po.supplier_id = $2)
   AND ($3::text IS NULL OR po.number ILIKE $3 OR s.name ILIKE $3)
   AND ($4::date IS NULL OR po.created_at >= $4::date) AND ($5::date IS NULL OR po.created_at < $5::date + 1)`;

export function listPurchaseOrders(user: CurrentUser, action: 'view' | 'export', f: Record<string, string | undefined>) {
  const params: unknown[] = [f.status || null, f.supplierId || null, f.q ? `%${f.q}%` : null, f.from || null, f.to || null];
  const scope = [scopeFilter(user, 'purchase_orders', 'view', 'po', params)];
  if (action === 'export') scope.push(scopeFilter(user, 'purchase_orders', 'export', 'po', params));
  return rows(pool, `${PO_LIST_SQL} AND ${scope.join(' AND ')} ORDER BY po.created_at DESC LIMIT 500`, params);
}

@Controller('purchase-orders')
export class PurchaseOrdersController {
  @Can('purchase_orders', 'view')
  @Get()
  list(@User() user: CurrentUser, @Query() filters: Record<string, string>) {
    return listPurchaseOrders(user, 'view', filters);
  }

  @Can('purchase_orders', 'export')
  @Get('export')
  async exportList(@User() user: CurrentUser, @Query() filters: Record<string, string>) {
    const data = await listPurchaseOrders(user, 'export', filters);
    const file = await tableXlsx({
      title: 'Purchase orders',
      columns: [
        { key: 'number', label: 'Order' }, { key: 'status', label: 'Status' }, { key: 'supplier_name', label: 'Supplier', weight: 2 },
        { key: 'warehouse_code', label: 'Warehouse' }, { key: 'outstanding_qty', label: 'Outstanding qty', numeric: true }, { key: 'total', label: 'Total (INR)', numeric: true },
      ],
      rows: data, totals: { total: data.reduce((sum, row) => sum.plus(row.total), D(0)).toFixed(2) },
    });
    await audit(pool, user, 'purchase_orders.export', 'purchase_orders', null, 'success', null, { rows: data.length, filters });
    return new StreamableFile(file, { type: XLSX_TYPE, disposition: 'attachment; filename="purchase-orders.xlsx"' });
  }

  @Can('purchase_orders', 'approve')
  @Get('approval-queue')
  async queue(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const orders = await rows(pool,
      `SELECT po.*, s.name AS supplier_name FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
        WHERE po.status = 'submitted' AND ${scopeFilter(user, 'purchase_orders', 'approve', 'po', params)} ORDER BY po.submitted_at`, params);
    return Promise.all(orders.map(async (po) => ({ ...po, decision: (await poActions(pool, user, po)).approve })));
  }

  @Can('purchase_orders', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const po = await findScoped<any>(pool, user, 'purchase_orders', 'purchase_orders', 'view', id);
    const lineIds = (await rows(pool, `SELECT id FROM purchase_order_lines WHERE purchase_order_id = $1`, [id])).map((row) => row.id);
    return {
      ...po,
      supplier: await one(pool, `SELECT id, code, name, gstin, credit_days, approval_status FROM suppliers WHERE id = $1`, [po.supplier_id]),
      warehouse: await one(pool, `SELECT id, code, name FROM warehouses WHERE id = $1`, [po.warehouse_id]),
      owner_name: (await one(pool, `SELECT full_name FROM users WHERE id = $1`, [po.owner_id])).full_name,
      lines: await linesOf(pool, id),
      allocations: await rows(pool,
        `SELECT a.id, a.po_line_id, a.quantity, a.cancelled_qty, a.reserved_qty, r.id AS requisition_id, r.number AS requisition_number, rl.line_no,
                (SELECT coalesce(json_agg(json_build_object('id', o.id, 'number', o.number, 'quantity', s.quantity)), '[]'::json)
                   FROM requisition_sources s JOIN sales_orders o ON o.id = s.sales_order_id WHERE s.requisition_line_id = a.requisition_line_id) AS orders
           FROM po_line_allocations a JOIN purchase_requisition_lines rl ON rl.id = a.requisition_line_id JOIN purchase_requisitions r ON r.id = rl.requisition_id
          WHERE a.po_line_id = ANY($1::uuid[]) ORDER BY r.number`, [lineIds]),
      receipts: await rows(pool, `SELECT id, number, received_on, status FROM grns WHERE purchase_order_id = $1 ORDER BY created_at`, [id]),
      returns: await rows(pool, `SELECT id, number, quantity, replaced_qty, status, replacement_required FROM supplier_returns WHERE po_line_id = ANY($1::uuid[]) ORDER BY created_at`, [lineIds]),
      invoices: await rows(pool, `SELECT id, number, supplier_invoice_no, status, billed_total FROM supplier_invoices WHERE purchase_order_id = $1 ORDER BY created_at`, [id]),
      revisions: await rows(pool,
        `SELECT r.revision, r.snapshot, r.saved_at, u.full_name AS saved_by FROM po_revisions r JOIN users u ON u.id = r.saved_by WHERE purchase_order_id = $1 ORDER BY revision DESC`, [id]),
      events: await rows(pool,
        `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'purchase_order' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: await poActions(pool, user, po),
    };
  }

  @Can('purchase_orders', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CreatePoDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'purchase_orders.create', async (db) => {
      if (await setting(db, 'po_requires_rfq', false)) throw new ForbiddenException('Purchases must go through an RFQ comparison; direct purchase orders are switched off');
      return createPurchaseOrder(db, user, { ...body, source: 'direct' });
    });
  }

  /** Any change to a submitted order returns it to draft so the new terms get a fresh review. */
  @Can('purchase_orders', 'edit')
  @Put(':id')
  edit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdatePoDto) {
    return tx(async (db) => {
      const po = await findScoped<any>(db, user, 'purchase_orders', 'purchase_orders', 'edit', id, true);
      if (po.version !== body.version) throw stale();
      if (!['draft', 'submitted', 'rejected'].includes(po.status)) throw new ConflictException(`A ${po.status.replace(/_/g, ' ')} order cannot be edited`);
      const current = await linesOf(db, id);
      const priced = await priceOrderLines(db, body.lines, current);
      await snapshot(db, user, id);
      await replaceLines(db, 'purchase_order_lines', 'purchase_order_id', id, priced);
      const saved = await rows(db, `SELECT id, line_no, product_id, quantity FROM purchase_order_lines WHERE purchase_order_id = $1`, [id]);
      for (const [index, line] of body.lines.entries()) {
        const row = saved.find((candidate) => candidate.line_no === index + 1)!;
        const had = await one(db, `SELECT 1 FROM po_line_allocations WHERE po_line_id = $1 LIMIT 1`, [row.id]);
        if (line.requisitionLineId && !had) {
          const source = await unordered(db, line.requisitionLineId);
          if (!source || source.branch_id !== po.branch_id || source.product_id !== row.product_id) throw new BadRequestException(`Line ${index + 1}: the requisition does not match`);
          if (D(source.unordered_qty).lte(0)) throw new ConflictException(`Line ${index + 1}: the requisition quantity has already been ordered`);
          await insert(db, 'po_line_allocations', { po_line_id: row.id, requisition_line_id: line.requisitionLineId, quantity: Decimal.min(source.unordered_qty, row.quantity).toFixed(3) });
        }
        // An order line cannot serve more than it now orders.
        let excess = D((await one(db, `SELECT coalesce(sum(quantity),0) AS quantity FROM po_line_allocations WHERE po_line_id = $1`, [row.id])).quantity).minus(row.quantity);
        for (const allocation of await rows(db, `SELECT * FROM po_line_allocations WHERE po_line_id = $1 ORDER BY id DESC`, [row.id])) {
          if (excess.lte(0)) break;
          const cut = Decimal.min(excess, allocation.quantity);
          if (cut.eq(allocation.quantity)) await db.query(`DELETE FROM po_line_allocations WHERE id = $1`, [allocation.id]);
          else await db.query(`UPDATE po_line_allocations SET quantity = quantity - $2 WHERE id = $1`, [allocation.id, cut.toFixed(3)]);
          excess = excess.minus(cut);
        }
      }
      const totals = orderTotals(priced, body.freightCharges ?? po.freight_charges, body.otherCharges ?? po.other_charges);
      await update(db, 'purchase_orders', id, {
        payment_terms: body.paymentTerms ?? po.payment_terms, credit_days: body.creditDays ?? po.credit_days, delivery_terms: body.deliveryTerms ?? po.delivery_terms,
        notes: body.notes ?? po.notes, freight_charges: body.freightCharges ?? po.freight_charges, other_charges: body.otherCharges ?? po.other_charges,
        ...totals, status: 'draft', version: po.version + 1, revision: po.revision + 1, revised_by: user.id, submitted_by: null, submitted_at: null,
      });
      await docEvent(db, 'purchase_order', id, user, 'Revised', po.status === 'submitted' ? 'Changed after submission; fresh approval required' : undefined);
      await audit(db, user, 'purchase_orders.edit', 'purchase_orders', id, 'success', null, { before: { ...po, lines: current } });
      return { ok: true };
    });
  }

  @Can('purchase_orders', 'submit')
  @Post(':id/submit')
  submit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    return command(user, id, 'submit', body, async (db, po) => {
      await db.query(`UPDATE purchase_orders SET status = 'submitted', submitted_by = $2, submitted_at = now() WHERE id = $1`, [id, user.id]);
      await snapshot(db, user, id);
      await docEvent(db, 'purchase_order', id, user, 'Submitted for approval', body.remarks);
      const approvers = await usersWith(db, 'purchase_orders', 'approve', po.branch_id, [user.id, po.created_by, po.revised_by]);
      await notifyUsers(db, approvers, `${po.number} is waiting for approval`, `/purchasing/orders/${id}`);
    });
  }

  @Can('purchase_orders', 'approve')
  @Post(':id/approve')
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    return command(user, id, 'approve', body, async (db, po) => {
      await db.query(`UPDATE purchase_orders SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, user.id]);
      await docEvent(db, 'purchase_order', id, user, 'Approved', body.remarks);
      await notifyUsers(db, [po.created_by, po.owner_id], `${po.number} was approved and can be issued`, `/purchasing/orders/${id}`);
    });
  }

  @Can('purchase_orders', 'reject')
  @Post(':id/reject')
  reject(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason for rejection');
    return command(user, id, 'reject', body, async (db, po) => {
      await db.query(`UPDATE purchase_orders SET status = 'rejected' WHERE id = $1`, [id]);
      await docEvent(db, 'purchase_order', id, user, 'Rejected', body.remarks);
      await notifyUsers(db, [po.created_by, po.owner_id], `${po.number} was rejected: ${body.remarks}`, `/purchasing/orders/${id}`);
    });
  }

  /** Only an approved order can be issued to the supplier. */
  @Can('purchase_orders', 'submit')
  @Post(':id/issue')
  issue(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    return command(user, id, 'issue', body, async (db, po) => {
      await db.query(`UPDATE purchase_orders SET status = 'issued', issued_by = $2, issued_at = now() WHERE id = $1`, [id, user.id]);
      await docEvent(db, 'purchase_order', id, user, 'Issued to supplier', body.remarks);
      await notifyWith(db, 'receipts', 'create', po.branch_id, `${po.number} was issued; expect delivery at the warehouse`, `/purchasing/orders/${id}`, [user.id]);
    });
  }

  @Can('purchase_orders', 'cancel')
  @Post(':id/cancel')
  cancel(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason for cancellation');
    return command(user, id, 'cancel', body, async (db) => {
      await cancelBalance(db, id);
      await db.query(`UPDATE purchase_orders SET status = 'cancelled' WHERE id = $1`, [id]);
      await docEvent(db, 'purchase_order', id, user, 'Cancelled', body.remarks);
    });
  }

  /** Stops waiting for the unreceived balance of a partly received order. What was accepted stays in stock. */
  @Can('purchase_orders', 'cancel')
  @Post(':id/close')
  close(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason for closing the order');
    return command(user, id, 'close', body, async (db) => {
      await cancelBalance(db, id);
      await db.query(`UPDATE purchase_orders SET status = 'closed' WHERE id = $1`, [id]);
      await docEvent(db, 'purchase_order', id, user, 'Closed with the balance cancelled', body.remarks);
    });
  }

  @Can('purchase_orders', 'export')
  @Get(':id/export')
  async export(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string) {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const po = await findScoped<any>(pool, user, 'purchase_orders', 'purchase_orders', 'export', id);
    const supplier = await one(pool, `SELECT name, gstin, address FROM suppliers WHERE id = $1`, [po.supplier_id]);
    const warehouse = await one(pool, `SELECT code, name FROM warehouses WHERE id = $1`, [po.warehouse_id]);
    const lines = await linesOf(pool, id);
    const document: PrintableDocument = {
      title: 'Purchase order',
      number: po.number,
      fields: [
        ['Supplier', supplier.name],
        ...(supplier.gstin ? [['Supplier GSTIN', supplier.gstin] as [string, string]] : []),
        ['Status', po.status.replace(/_/g, ' ')],
        ['Revision', String(po.revision)],
        ['Deliver to', `${warehouse.code} ${warehouse.name}`],
        ...(po.payment_terms ? [['Payment terms', po.payment_terms] as [string, string]] : []),
        ['Credit days', String(po.credit_days)],
        ...(po.delivery_terms ? [['Delivery terms', po.delivery_terms] as [string, string]] : []),
        ...(D(po.freight_charges).gt(0) ? [['Freight', po.freight_charges] as [string, string]] : []),
        ...(D(po.other_charges).gt(0) ? [['Other charges', po.other_charges] as [string, string]] : []),
      ],
      lines: lines.map((line) => ({ ...line, discount_pct: '0' })),
      totals: po,
      priceMode: 'exclusive',
      notes: [po.notes, D(po.freight_charges).plus(po.other_charges).gt(0) ? 'The total includes freight and other charges, which are not taxed here.' : '']
        .filter(Boolean).join('\n') || null,
    };
    const file = await (format === 'pdf' ? toPdf(document) : documentXlsx(document));
    await audit(pool, user, 'purchase_orders.export', 'purchase_orders', id, 'success', null, { format, revision: po.revision });
    return new StreamableFile(file, { type: format === 'pdf' ? 'application/pdf' : XLSX_TYPE, disposition: `attachment; filename="${po.number}-r${po.revision}.${format}"` });
  }
}
