/** PUR-01 and PUR-02: purchase requisitions from shortages or replenishment, RFQs, supplier quotes, landed-cost comparison and award. */
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsUUID, Min, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { REQUIREMENT_SQL, refreshRequisition, shortageOf } from '../common/ledger';
import { nextNumber } from '../common/numbering';
import { DateOnly, Money, NonNegativeQuantity, Quantity, Text } from '../common/validation';
import { docEvent, mayBranch, notifyUsers, notifyWith, once, orderEvent } from '../common/workflow';
import { createPurchaseOrder } from './purchase-orders';

const D = (value: Decimal.Value) => new Decimal(value);

class ShortageRequisitionDto {
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('4', { each: true }) requirementIds?: string[];
  @IsOptional() @IsUUID() salesOrderId?: string;
  @DateOnly() requiredBy: string;
  @IsOptional() @Text(1000) notes?: string;
}
class RequisitionLineDto {
  @IsUUID() productId: string;
  @Quantity() quantity: string;
}
class ManualRequisitionDto {
  @IsUUID() branchId: string;
  @IsIn(['replenishment', 'manual']) source: string;
  @DateOnly() requiredBy: string;
  @IsOptional() @Text(1000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RequisitionLineDto) lines: RequisitionLineDto[];
}
class RemarksDto {
  @Text(1000) remarks: string;
}
class RfqDto {
  @IsUUID() requisitionId: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsUUID('4', { each: true }) supplierIds: string[];
  @DateOnly() dueDate: string;
  @IsOptional() @Text(1000) notes?: string;
  @IsOptional() @Text(500) singleSourceReason?: string;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) lineIds?: string[];
}
class QuoteLineDto {
  @IsUUID() rfqLineId: string;
  @Money() unitPrice: string;
  @IsOptional() @NonNegativeQuantity() availableQty?: string;
  @IsOptional() @IsInt() @Min(0) deliveryDays?: number;
  @IsOptional() @Text(60) qualityGrade?: string;
}
class QuoteDto {
  @IsOptional() @Text(60) quoteRef?: string;
  @IsOptional() @DateOnly() validUntil?: string;
  @IsOptional() @Text(300) paymentTerms?: string;
  @IsOptional() @IsInt() @Min(0) creditDays?: number;
  @IsOptional() @IsInt() @Min(0) leadTimeDays?: number;
  @IsOptional() @Money() freight?: string;
  @IsOptional() @Money() otherCharges?: string;
  @IsOptional() @Text(500) qualityNote?: string;
  @IsOptional() @Text(1000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => QuoteLineDto) lines: QuoteLineDto[];
}
class AwardItemDto {
  @IsUUID() rfqLineId: string;
  @IsUUID() supplierId: string;
  @Quantity() quantity: string;
  /** Needed when the chosen offer is not the lowest landed cost. */
  @IsOptional() @Text(500) reason?: string;
}
class AwardDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @Text(1000) deliveryTerms?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => AwardItemDto) awards: AwardItemDto[];
}

const attachment = (name: string, type: string, body: Buffer) => new StreamableFile(body, { type, disposition: `attachment; filename="${name}"` });

/** The quantity of each requisition line that is not yet ordered or cancelled. */
const REQUISITION_LINES_SQL = `
  SELECT l.id, l.line_no, l.product_id, l.quantity, l.cancelled_qty, p.sku, p.name, p.unit_code,
         coalesce((SELECT sum(a.quantity - a.cancelled_qty) FROM po_line_allocations a WHERE a.requisition_line_id = l.id), 0) AS ordered_qty,
         l.quantity - l.cancelled_qty - coalesce((SELECT sum(a.quantity - a.cancelled_qty) FROM po_line_allocations a WHERE a.requisition_line_id = l.id), 0) AS unordered_qty,
         coalesce((SELECT sum(least(a.quantity - a.cancelled_qty, pl.accepted_qty)) FROM po_line_allocations a JOIN purchase_order_lines pl ON pl.id = a.po_line_id
                    WHERE a.requisition_line_id = l.id), 0) AS accepted_qty
    FROM purchase_requisition_lines l JOIN products p ON p.id = l.product_id`;

/** Cancels what is not yet ordered on a requisition, or on one of its lines, and the order shares that depended on it. */
async function cancelUnordered(db: Db, user: CurrentUser, requisitionId: string) {
  let cancelled = D(0);
  for (const line of await rows(db, `${REQUISITION_LINES_SQL} WHERE l.requisition_id = $1 FOR UPDATE OF l`, [requisitionId])) {
    const free = D(line.unordered_qty);
    if (free.lte(0)) continue;
    await db.query(`UPDATE purchase_requisition_lines SET cancelled_qty = cancelled_qty + $2 WHERE id = $1`, [line.id, free.toFixed(3)]);
    let left = free;
    for (const source of await rows(db,
      `SELECT * FROM requisition_sources WHERE requisition_line_id = $1 AND quantity - fulfilled_qty - cancelled_qty > 0 ORDER BY created_at DESC, id DESC FOR UPDATE`, [line.id])) {
      if (left.lte(0)) break;
      const take = Decimal.min(left, D(source.quantity).minus(source.fulfilled_qty).minus(source.cancelled_qty));
      await db.query(`UPDATE requisition_sources SET cancelled_qty = cancelled_qty + $2 WHERE id = $1`, [source.id, take.toFixed(3)]);
      left = left.minus(take);
      if (source.sales_order_id) {
        await orderEvent(db, user, source.sales_order_id, 'Purchasing', 'Purchase requisition cancelled', `${take.toFixed(3)} of ${line.sku} no longer requested`, 'purchase_requisition', requisitionId);
      }
    }
    cancelled = cancelled.plus(free);
  }
  await refreshRequisition(db, requisitionId);
  return cancelled;
}

/** Landed cost per offer: quote price plus the quote's freight and other charges shared by line value. */
export async function comparison(db: Db, rfqId: string) {
  const lines = await rows(db,
    `SELECT l.*, p.sku, p.name, p.unit_code,
            coalesce((SELECT sum(a.quantity) FROM rfq_awards a WHERE a.rfq_line_id = l.id), 0) AS awarded_qty
       FROM rfq_lines l JOIN products p ON p.id = l.product_id WHERE l.rfq_id = $1 ORDER BY l.line_no`, [rfqId]);
  const quotes = await rows(db,
    `SELECT q.*, s.code AS supplier_code, s.name AS supplier_name, s.approval_status FROM supplier_quotes q JOIN suppliers s ON s.id = q.supplier_id WHERE q.rfq_id = $1 ORDER BY s.code`, [rfqId]);
  const quoteLines = await rows(db,
    `SELECT ql.*, coalesce((SELECT sum(a.quantity) FROM rfq_awards a WHERE a.quote_line_id = ql.id), 0) AS awarded_qty
       FROM supplier_quote_lines ql JOIN supplier_quotes q ON q.id = ql.quote_id WHERE q.rfq_id = $1`, [rfqId]);
  const today = new Date().toISOString().slice(0, 10);
  const extras = new Map<string, { value: Decimal; extra: Decimal }>();
  for (const quote of quotes) {
    const value = quoteLines.filter((ql) => ql.quote_id === quote.id).reduce((sum, ql) => {
      const line = lines.find((l) => l.id === ql.rfq_line_id)!;
      return sum.plus(D(line.quantity).times(ql.unit_price));
    }, D(0));
    extras.set(quote.id, { value, extra: D(quote.freight).plus(quote.other_charges) });
  }
  const result = lines.map((line) => {
    const offers = quotes.flatMap((quote) => {
      const ql = quoteLines.find((candidate) => candidate.quote_id === quote.id && candidate.rfq_line_id === line.id);
      if (!ql) return [];
      const base = D(line.quantity).times(ql.unit_price);
      const { value, extra } = extras.get(quote.id)!;
      const landedTotal = base.plus(value.gt(0) ? extra.times(base).div(value) : 0);
      return [{
        quote_id: quote.id, quote_line_id: ql.id, supplier_id: quote.supplier_id, supplier_code: quote.supplier_code, supplier_name: quote.supplier_name,
        supplier_status: quote.approval_status, unit_price: ql.unit_price, landed_unit: landedTotal.div(line.quantity).toFixed(4), landed_total: landedTotal.toFixed(2),
        available_qty: ql.available_qty, delivery_days: ql.delivery_days ?? quote.lead_time_days, credit_days: quote.credit_days, quality_grade: ql.quality_grade,
        quality_note: quote.quality_note, payment_terms: quote.payment_terms, valid_until: quote.valid_until, expired: !!quote.valid_until && quote.valid_until < today,
        awarded_qty: ql.awarded_qty, lowest: false,
      }];
    });
    const lowest = offers.reduce<string | undefined>((best, offer) => (best === undefined || D(offer.landed_unit).lt(best) ? offer.landed_unit : best), undefined);
    for (const offer of offers) offer.lowest = lowest !== undefined && D(offer.landed_unit).eq(lowest);
    return { ...line, remaining_qty: D(line.quantity).minus(line.awarded_qty).toFixed(3), offers, lowest_landed_unit: lowest ?? null };
  });
  return { lines: result, quotes };
}

const LIST_SCOPE = (user: CurrentUser, module: string, alias: string, params: unknown[]) => scopeFilter(user, module, 'view', alias, params);

@Controller('purchasing')
export class PurchasingController {
  // ---- Requisitions -------------------------------------------------------------------------------------------

  @Can('requisitions', 'view')
  @Get('requisitions')
  requisitions(@User() user: CurrentUser, @Query('status') status?: string, @Query('q') q?: string) {
    const params: unknown[] = [status || null, q ? `%${q}%` : null];
    return rows(pool,
      `SELECT r.*, u.full_name AS owner_name,
              (SELECT count(*)::int FROM purchase_requisition_lines l WHERE l.requisition_id = r.id) AS lines,
              (SELECT coalesce(sum(l.quantity - l.cancelled_qty),0) FROM purchase_requisition_lines l WHERE l.requisition_id = r.id) AS requested_qty
         FROM purchase_requisitions r JOIN users u ON u.id = r.owner_id
        WHERE ($1::text IS NULL OR r.status = $1) AND ($2::text IS NULL OR r.number ILIKE $2) AND ${LIST_SCOPE(user, 'requisitions', 'r', params)}
        ORDER BY r.created_at DESC LIMIT 300`, params);
  }

  @Can('requisitions', 'view')
  @Get('requisitions/:id')
  async requisition(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const requisition = await findScoped<any>(pool, user, 'purchase_requisitions', 'requisitions', 'view', id);
    const lines = await rows(pool, `${REQUISITION_LINES_SQL} WHERE l.requisition_id = $1 ORDER BY l.line_no`, [id]);
    const may = (action: 'cancel' | 'create' | 'edit') => !!user.permissions[`requisitions:${action}`] && mayBranch(user, 'requisitions', action, requisition.branch_id);
    return {
      ...requisition,
      owner_name: (await one(pool, `SELECT full_name FROM users WHERE id = $1`, [requisition.owner_id])).full_name,
      lines: await Promise.all(lines.map(async (line) => ({
        ...line,
        sources: await rows(pool,
          `SELECT s.id, s.quantity, s.fulfilled_qty, s.cancelled_qty, o.id AS sales_order_id, o.number AS sales_order_number, sl.line_no AS sales_order_line_no
             FROM requisition_sources s LEFT JOIN sales_orders o ON o.id = s.sales_order_id LEFT JOIN sales_order_lines sl ON sl.id = s.sales_order_line_id
            WHERE s.requisition_line_id = $1 ORDER BY s.created_at`, [line.id]),
        orders: await rows(pool,
          `SELECT po.id, po.number, po.status, a.quantity - a.cancelled_qty AS quantity, pl.accepted_qty FROM po_line_allocations a
             JOIN purchase_order_lines pl ON pl.id = a.po_line_id JOIN purchase_orders po ON po.id = pl.purchase_order_id WHERE a.requisition_line_id = $1 ORDER BY po.number`, [line.id]),
      }))),
      rfqs: await rows(pool, `SELECT id, number, status FROM rfqs WHERE requisition_id = $1 ORDER BY created_at`, [id]),
      events: await rows(pool, `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'purchase_requisition' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: {
        cancel: { allowed: may('cancel') && !['cancelled', 'closed'].includes(requisition.status) && lines.some((l) => D(l.unordered_qty).gt(0)), reason: !may('cancel') ? 'You do not have permission' : 'Nothing is left to cancel' },
        rfq: { allowed: !!user.permissions['rfqs:create'] && requisition.status === 'open' && lines.some((l) => D(l.unordered_qty).gt(0)), reason: requisition.status !== 'open' ? `Not available while ${requisition.status}` : undefined },
      },
    };
  }

  /** Buys what approved orders still lack. The shortage is recalculated inside the transaction, so a retry or a second user cannot request it twice. */
  @Can('requisitions', 'create')
  @Post('requisitions/from-shortages')
  fromShortages(@User() user: CurrentUser, @Body() body: ShortageRequisitionDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'requisitions.from_shortages', async (db) => {
      let ids = body.requirementIds ?? [];
      if (!ids.length && body.salesOrderId) {
        ids = (await rows(db, `SELECT id FROM material_requirements WHERE sales_order_id = $1 AND status = 'open'`, [body.salesOrderId])).map((row) => row.id);
      }
      if (!ids.length) throw new BadRequestException('Choose the shortages or the sales order to buy for');
      await db.query(`SELECT id FROM material_requirements WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids]);
      const requirements = (await rows(db, `${REQUIREMENT_SQL} WHERE mr.id = ANY($1::uuid[]) AND mr.status = 'open' ORDER BY mr.created_at, mr.id`, [ids]))
        .map((requirement) => ({ requirement, shortage: shortageOf(requirement) })).filter((item) => item.shortage.gt(0));
      if (!requirements.length) throw new BadRequestException('There is no shortage left to request; it may already be on a requisition or order');
      const orders = await rows(db, `SELECT * FROM sales_orders WHERE id = ANY($1::uuid[])`, [[...new Set(requirements.map((item) => item.requirement.sales_order_id))]]);
      if (orders.some((order) => order.status !== 'approved')) throw new ConflictException('Only approved orders can be bought for');
      const branches = new Set(orders.map((order) => order.branch_id));
      if (branches.size > 1) throw new BadRequestException('Choose shortages from one branch at a time');
      const branchId = orders[0].branch_id;
      if (!mayBranch(user, 'requisitions', 'create', branchId)) throw new ForbiddenException('You cannot create requisitions for this branch');

      const requisition = await insert(db, 'purchase_requisitions', {
        number: await nextNumber(db, 'purchase_requisition'), branch_id: branchId, owner_id: user.id, source: 'shortage', required_by: body.requiredBy,
        notes: body.notes ?? null, created_by: user.id,
      });
      const byProduct = new Map<string, typeof requirements>();
      for (const item of requirements) byProduct.set(item.requirement.product_id, [...(byProduct.get(item.requirement.product_id) ?? []), item]);
      let lineNo = 0;
      for (const [productId, items] of byProduct) {
        const total = items.reduce((sum, item) => sum.plus(item.shortage), D(0));
        const line = await insert(db, 'purchase_requisition_lines', { requisition_id: requisition.id, line_no: (lineNo += 1), product_id: productId, quantity: total.toFixed(3) });
        for (const { requirement, shortage } of items) {
          await insert(db, 'requisition_sources', {
            requisition_line_id: line.id, requirement_id: requirement.id, sales_order_id: requirement.sales_order_id,
            sales_order_line_id: requirement.sales_order_line_id, quantity: shortage.toFixed(3),
          });
          await orderEvent(db, user, requirement.sales_order_id, 'Purchasing', 'Purchase requisition raised', `${requisition.number}: ${shortage.toFixed(3)} short`, 'purchase_requisition', requisition.id);
        }
      }
      await docEvent(db, 'purchase_requisition', requisition.id, user, 'Created from shortages', body.notes);
      await audit(db, user, 'requisitions.create', 'purchase_requisitions', requisition.id, 'success', null, { source: 'shortage', requirements: requirements.length });
      await notifyWith(db, 'rfqs', 'create', branchId, `${requisition.number} needs quotations`, `/purchasing/requisitions/${requisition.id}`, [user.id]);
      return { id: requisition.id, number: requisition.number };
    });
  }

  /** Replenishment or one-off requisition that serves no particular sales order. */
  @Can('requisitions', 'create')
  @Post('requisitions')
  create(@User() user: CurrentUser, @Body() body: ManualRequisitionDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'requisitions.create', async (db) => {
      if (!mayBranch(user, 'requisitions', 'create', body.branchId)) throw new ForbiddenException('You cannot create requisitions for this branch');
      const requisition = await insert(db, 'purchase_requisitions', {
        number: await nextNumber(db, 'purchase_requisition'), branch_id: body.branchId, owner_id: user.id, source: body.source, required_by: body.requiredBy,
        notes: body.notes ?? null, created_by: user.id,
      });
      for (const [index, line] of body.lines.entries()) {
        if (!(await one(db, `SELECT 1 FROM products WHERE id = $1 AND is_active`, [line.productId]))) throw new BadRequestException(`Line ${index + 1}: the item is not available`);
        await insert(db, 'purchase_requisition_lines', { requisition_id: requisition.id, line_no: index + 1, product_id: line.productId, quantity: line.quantity });
      }
      await docEvent(db, 'purchase_requisition', requisition.id, user, `Created (${body.source})`, body.notes);
      await audit(db, user, 'requisitions.create', 'purchase_requisitions', requisition.id, 'success', null, { source: body.source });
      return { id: requisition.id, number: requisition.number };
    });
  }

  @Can('requisitions', 'cancel')
  @Post('requisitions/:id/cancel')
  cancelRequisition(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: RemarksDto) {
    return tx(async (db) => {
      const requisition = await findScoped<any>(db, user, 'purchase_requisitions', 'requisitions', 'cancel', id, true);
      if (['cancelled', 'closed'].includes(requisition.status)) throw new ConflictException(`This requisition is already ${requisition.status}`);
      const cancelled = await cancelUnordered(db, user, id);
      if (cancelled.lte(0)) throw new ConflictException('Everything on this requisition is already on an order');
      await docEvent(db, 'purchase_requisition', id, user, 'Unordered quantity cancelled', body.remarks, { quantity: cancelled.toFixed(3) });
      await audit(db, user, 'requisitions.cancel', 'purchase_requisitions', id, 'success', body.remarks, { quantity: cancelled.toFixed(3) });
      return { cancelled: cancelled.toFixed(3) };
    });
  }

  @Can('requisitions', 'export')
  @Get('requisitions/:id/export')
  async exportRequisition(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string) {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const requisition = await findScoped<any>(pool, user, 'purchase_requisitions', 'requisitions', 'export', id);
    const lines = await rows(pool, `${REQUISITION_LINES_SQL} WHERE l.requisition_id = $1 ORDER BY l.line_no`, [id]);
    const report: TableReport = {
      title: 'Purchase requisition', number: requisition.number,
      fields: [['Status', requisition.status], ['Source', requisition.source], ['Required by', requisition.required_by], ...(requisition.notes ? [['Notes', requisition.notes] as [string, string]] : [])],
      columns: [
        { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item', weight: 2 }, { key: 'unit_code', label: 'Unit' }, { key: 'quantity', label: 'Requested', numeric: true },
        { key: 'cancelled_qty', label: 'Cancelled', numeric: true }, { key: 'ordered_qty', label: 'Ordered', numeric: true }, { key: 'accepted_qty', label: 'Accepted', numeric: true },
        { key: 'unordered_qty', label: 'To order', numeric: true },
      ],
      rows: lines,
    };
    await audit(pool, user, 'requisitions.export', 'purchase_requisitions', id, 'success', null, { format });
    return format === 'pdf' ? attachment(`${requisition.number}.pdf`, 'application/pdf', await tablePdf(report)) : attachment(`${requisition.number}.xlsx`, XLSX_TYPE, await tableXlsx(report));
  }

  // ---- RFQs -----------------------------------------------------------------------------------------------------

  @Can('rfqs', 'view')
  @Get('rfqs')
  rfqs(@User() user: CurrentUser, @Query('status') status?: string) {
    const params: unknown[] = [status || null];
    return rows(pool,
      `SELECT r.*, q.number AS requisition_number, u.full_name AS owner_name,
              (SELECT count(*)::int FROM rfq_suppliers s WHERE s.rfq_id = r.id) AS suppliers,
              (SELECT count(*)::int FROM supplier_quotes sq WHERE sq.rfq_id = r.id) AS quotes
         FROM rfqs r JOIN purchase_requisitions q ON q.id = r.requisition_id JOIN users u ON u.id = r.owner_id
        WHERE ($1::text IS NULL OR r.status = $1) AND ${LIST_SCOPE(user, 'rfqs', 'r', params)} ORDER BY r.created_at DESC LIMIT 300`, params);
  }

  @Can('rfqs', 'view')
  @Get('rfqs/:id')
  async rfq(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const rfq = await findScoped<any>(pool, user, 'rfqs', 'rfqs', 'view', id);
    const may = (action: 'edit' | 'submit' | 'cancel') => !!user.permissions[`rfqs:${action}`] && mayBranch(user, 'rfqs', action, rfq.branch_id);
    const compare = await comparison(pool, id);
    const live = ['sent', 'partially_awarded'].includes(rfq.status);
    return {
      ...rfq,
      requisition: await one(pool, `SELECT id, number, required_by FROM purchase_requisitions WHERE id = $1`, [rfq.requisition_id]),
      suppliers: await rows(pool,
        `SELECT s.id, s.code, s.name, s.approval_status, rs.status, rs.invited_at FROM rfq_suppliers rs JOIN suppliers s ON s.id = rs.supplier_id WHERE rs.rfq_id = $1 ORDER BY s.code`, [id]),
      ...compare,
      awards: await rows(pool,
        `SELECT a.id, a.quantity, a.reason, a.created_at, s.name AS supplier_name, p.sku, po.id AS purchase_order_id, po.number AS purchase_order_number
           FROM rfq_awards a JOIN supplier_quote_lines ql ON ql.id = a.quote_line_id JOIN supplier_quotes q ON q.id = ql.quote_id JOIN suppliers s ON s.id = q.supplier_id
           JOIN rfq_lines l ON l.id = a.rfq_line_id JOIN products p ON p.id = l.product_id
           LEFT JOIN purchase_order_lines pl ON pl.id = a.po_line_id LEFT JOIN purchase_orders po ON po.id = pl.purchase_order_id WHERE a.rfq_id = $1 ORDER BY a.created_at`, [id]),
      events: await rows(pool, `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'rfq' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: {
        send: { allowed: rfq.status === 'draft' && may('submit'), reason: rfq.status !== 'draft' ? 'Already sent' : undefined },
        quote: { allowed: live && may('edit'), reason: !live ? 'Quotes can be entered once the RFQ is sent and until it is fully awarded' : undefined },
        award: { allowed: live && may('edit') && !!user.permissions['purchase_orders:create'], reason: !live ? 'Nothing to award' : undefined },
        cancel: { allowed: ['draft', 'sent'].includes(rfq.status) && may('cancel') && !compare.lines.some((l) => D(l.awarded_qty).gt(0)), reason: undefined },
      },
    };
  }

  @Can('rfqs', 'create')
  @Post('rfqs')
  createRfq(@User() user: CurrentUser, @Body() body: RfqDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'rfqs.create', async (db) => {
      const requisition = await findScoped<any>(db, user, 'purchase_requisitions', 'requisitions', 'view', body.requisitionId, true);
      if (!mayBranch(user, 'rfqs', 'create', requisition.branch_id)) throw new ForbiddenException('You cannot create RFQs for this branch');
      if (requisition.status !== 'open') throw new ConflictException(`A ${requisition.status} requisition cannot be quoted`);
      const suppliers = [...new Set(body.supplierIds)];
      const usable = await rows(db, `SELECT id, name FROM suppliers WHERE id = ANY($1::uuid[]) AND is_active AND approval_status = 'approved'`, [suppliers]);
      if (usable.length !== suppliers.length) throw new BadRequestException('Only approved, active suppliers can be asked for a quotation');
      if (suppliers.length < 2 && !body.singleSourceReason) throw new BadRequestException('Ask at least two suppliers, or give the reason for a single source');
      const lines = (await rows(db, `${REQUISITION_LINES_SQL} WHERE l.requisition_id = $1 AND ($2::uuid[] IS NULL OR l.id = ANY($2)) ORDER BY l.line_no FOR UPDATE OF l`,
        [body.requisitionId, body.lineIds?.length ? body.lineIds : null])).filter((line) => D(line.unordered_qty).gt(0));
      if (!lines.length) throw new BadRequestException('Nothing on this requisition is left to order');
      const rfq = await insert(db, 'rfqs', {
        number: await nextNumber(db, 'rfq'), requisition_id: requisition.id, branch_id: requisition.branch_id, owner_id: user.id, due_date: body.dueDate,
        notes: body.notes ?? null, single_source_reason: body.singleSourceReason ?? null, created_by: user.id,
      });
      for (const [index, line] of lines.entries()) {
        await insert(db, 'rfq_lines', { rfq_id: rfq.id, line_no: index + 1, requisition_line_id: line.id, product_id: line.product_id, quantity: D(line.unordered_qty).toFixed(3) });
      }
      for (const supplierId of suppliers) await insert(db, 'rfq_suppliers', { rfq_id: rfq.id, supplier_id: supplierId });
      await docEvent(db, 'rfq', rfq.id, user, 'Drafted', body.singleSourceReason);
      await docEvent(db, 'purchase_requisition', requisition.id, user, `${rfq.number} drafted`);
      await audit(db, user, 'rfqs.create', 'rfqs', rfq.id, 'success', null, { suppliers: usable.map((s) => s.name) });
      return { id: rfq.id, number: rfq.number };
    });
  }

  @Can('rfqs', 'submit')
  @Post('rfqs/:id/send')
  sendRfq(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const rfq = await findScoped<any>(db, user, 'rfqs', 'rfqs', 'submit', id, true);
      if (rfq.status !== 'draft') throw new ConflictException('This RFQ was already sent');
      await db.query(`UPDATE rfqs SET status = 'sent', version = version + 1 WHERE id = $1`, [id]);
      await docEvent(db, 'rfq', id, user, 'Sent to suppliers');
      await audit(db, user, 'rfqs.send', 'rfqs', id);
      return { ok: true };
    });
  }

  /** Records or replaces the quote one supplier gave. A quote that has been awarded cannot be changed. */
  @Can('rfqs', 'edit')
  @Put('rfqs/:id/quotes/:supplierId')
  enterQuote(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('supplierId', ParseUUIDPipe) supplierId: string, @Body() body: QuoteDto) {
    return tx(async (db) => {
      const rfq = await findScoped<any>(db, user, 'rfqs', 'rfqs', 'edit', id, true);
      if (!['sent', 'partially_awarded'].includes(rfq.status)) throw new ConflictException('Quotes can be entered once the RFQ is sent');
      const invited = await one(db, `SELECT status FROM rfq_suppliers WHERE rfq_id = $1 AND supplier_id = $2 FOR UPDATE`, [id, supplierId]);
      if (!invited) throw new BadRequestException('This supplier was not asked to quote');
      const lines = await rows(db, `SELECT id, quantity FROM rfq_lines WHERE rfq_id = $1`, [id]);
      const seen = new Set<string>();
      for (const line of body.lines) {
        if (!lines.some((l) => l.id === line.rfqLineId)) throw new BadRequestException('A quoted line does not belong to this RFQ');
        if (seen.has(line.rfqLineId)) throw new BadRequestException('A line is quoted twice');
        seen.add(line.rfqLineId);
      }
      const existing = await one(db, `SELECT id FROM supplier_quotes WHERE rfq_id = $1 AND supplier_id = $2 FOR UPDATE`, [id, supplierId]);
      if (existing && (await one(db, `SELECT 1 FROM rfq_awards a JOIN supplier_quote_lines ql ON ql.id = a.quote_line_id WHERE ql.quote_id = $1 LIMIT 1`, [existing.id]))) {
        throw new ConflictException('This quote has already been awarded and cannot be changed');
      }
      const header = {
        quote_ref: body.quoteRef ?? null, valid_until: body.validUntil ?? null, payment_terms: body.paymentTerms ?? null, credit_days: body.creditDays ?? 0,
        lead_time_days: body.leadTimeDays ?? 0, freight: body.freight ?? '0', other_charges: body.otherCharges ?? '0', quality_note: body.qualityNote ?? null,
        notes: body.notes ?? null, entered_by: user.id, entered_at: new Date(),
      };
      let quoteId: string;
      if (existing) {
        quoteId = existing.id;
        const keys = Object.keys(header);
        await db.query(`UPDATE supplier_quotes SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [quoteId, ...keys.map((k) => (header as any)[k])]);
        await db.query(`DELETE FROM supplier_quote_lines WHERE quote_id = $1`, [quoteId]);
      } else {
        quoteId = (await insert(db, 'supplier_quotes', { rfq_id: id, supplier_id: supplierId, ...header })).id;
      }
      for (const line of body.lines) {
        await insert(db, 'supplier_quote_lines', {
          quote_id: quoteId, rfq_line_id: line.rfqLineId, unit_price: line.unitPrice, available_qty: line.availableQty ?? null,
          delivery_days: line.deliveryDays ?? null, quality_grade: line.qualityGrade ?? null,
        });
      }
      await db.query(`UPDATE rfq_suppliers SET status = 'quoted' WHERE rfq_id = $1 AND supplier_id = $2`, [id, supplierId]);
      await docEvent(db, 'rfq', id, user, existing ? 'Quote replaced' : 'Quote received', body.quoteRef, { supplierId });
      await audit(db, user, 'rfqs.quote', 'rfqs', id, 'success', null, { supplierId, lines: body.lines.length });
      return { id: quoteId };
    });
  }

  @Can('rfqs', 'edit')
  @Post('rfqs/:id/decline/:supplierId')
  decline(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('supplierId', ParseUUIDPipe) supplierId: string) {
    return tx(async (db) => {
      await findScoped(db, user, 'rfqs', 'rfqs', 'edit', id, true);
      if (await one(db, `SELECT 1 FROM supplier_quotes WHERE rfq_id = $1 AND supplier_id = $2`, [id, supplierId])) throw new ConflictException('This supplier has already quoted');
      const done = await one(db, `UPDATE rfq_suppliers SET status = 'declined' WHERE rfq_id = $1 AND supplier_id = $2 RETURNING supplier_id`, [id, supplierId]);
      if (!done) throw new NotFoundException('Supplier not on this RFQ');
      await docEvent(db, 'rfq', id, user, 'Supplier declined', undefined, { supplierId });
      return { ok: true };
    });
  }

  /**
   * Awards quantities to suppliers, split by line if wanted, and drafts one purchase order per supplier.
   * Choosing an offer that is not the lowest landed cost needs a reason.
   */
  @Can('rfqs', 'edit')
  @Post('rfqs/:id/award')
  award(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: AwardDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, `rfqs.award.${id}`, async (db) => {
      const rfq = await findScoped<any>(db, user, 'rfqs', 'rfqs', 'edit', id, true);
      if (!['sent', 'partially_awarded'].includes(rfq.status)) throw new ConflictException('This RFQ cannot be awarded');
      const compare = await comparison(db, id);
      const today = new Date().toISOString().slice(0, 10);
      const planned = new Map<string, Decimal>();
      const bySupplier = new Map<string, { offer: any; line: any; quantity: Decimal; reason?: string }[]>();
      for (const award of body.awards) {
        const line = compare.lines.find((l) => l.id === award.rfqLineId);
        const offer = line?.offers.find((o: any) => o.supplier_id === award.supplierId);
        if (!line || !offer) throw new BadRequestException('A supplier has not quoted for one of the lines');
        if (offer.expired || (offer.valid_until && offer.valid_until < today)) throw new BadRequestException(`${offer.supplier_name}'s quote has expired`);
        const quantity = D(award.quantity);
        const key2 = `${line.id}`;
        const total = (planned.get(key2) ?? D(0)).plus(quantity);
        if (total.gt(line.remaining_qty)) throw new BadRequestException(`${line.sku}: only ${line.remaining_qty} is left to award`);
        planned.set(key2, total);
        if (offer.available_qty !== null && D(offer.awarded_qty).plus(quantity).gt(offer.available_qty)) {
          throw new BadRequestException(`${offer.supplier_name} can supply only ${offer.available_qty} of ${line.sku}`);
        }
        if (!offer.lowest && !award.reason) throw new BadRequestException(`${line.sku}: ${offer.supplier_name} is not the lowest landed cost; give the reason for choosing it`);
        bySupplier.set(award.supplierId, [...(bySupplier.get(award.supplierId) ?? []), { offer, line, quantity, reason: award.reason }]);
      }
      const created: { id: string; number: string; supplier: string }[] = [];
      for (const [supplierId, items] of bySupplier) {
        const quote = compare.quotes.find((q) => q.supplier_id === supplierId)!;
        const firstFromQuote = !(await one(db, `SELECT 1 FROM rfq_awards a JOIN supplier_quote_lines ql ON ql.id = a.quote_line_id WHERE ql.quote_id = $1 LIMIT 1`, [quote.id]));
        const lines = items.map(({ line, offer, quantity }) => {
          const days = offer.delivery_days ?? 0;
          const date = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
          return { productId: line.product_id, quantity: quantity.toFixed(3), unitPrice: offer.unit_price, deliveryDate: date, requisitionLineId: line.requisition_line_id };
        });
        const po = await createPurchaseOrder(db, user, {
          supplierId, warehouseId: body.warehouseId, rfqId: id, source: 'rfq', paymentTerms: quote.payment_terms, creditDays: quote.credit_days,
          deliveryTerms: body.deliveryTerms, notes: `Awarded from ${rfq.number}${quote.quote_ref ? ` (quote ${quote.quote_ref})` : ''}`,
          freightCharges: firstFromQuote ? quote.freight : '0', otherCharges: firstFromQuote ? quote.other_charges : '0', lines,
        });
        const poLines = await rows(db, `SELECT id FROM purchase_order_lines WHERE purchase_order_id = $1 ORDER BY line_no`, [po.id]);
        for (const [index, { line, offer, quantity, reason }] of items.entries()) {
          await insert(db, 'rfq_awards', {
            rfq_id: id, rfq_line_id: line.id, quote_line_id: offer.quote_line_id, quantity: quantity.toFixed(3), reason: reason ?? null,
            po_line_id: poLines[index].id, created_by: user.id,
          });
        }
        created.push({ ...po, supplier: items[0].offer.supplier_name });
      }
      const after = await comparison(db, id);
      const done = after.lines.every((line) => D(line.remaining_qty).lte(0));
      await db.query(`UPDATE rfqs SET status = $2, version = version + 1 WHERE id = $1`, [id, done ? 'awarded' : 'partially_awarded']);
      await docEvent(db, 'rfq', id, user, done ? 'Awarded' : 'Partly awarded', created.map((po) => `${po.number} (${po.supplier})`).join(', '));
      await audit(db, user, 'rfqs.award', 'rfqs', id, 'success', null, { purchaseOrders: created.map((po) => po.number) });
      await notifyUsers(db, [rfq.owner_id], `${rfq.number}: ${created.length} draft purchase order(s) created`, `/purchasing/rfqs/${id}`);
      return { purchaseOrders: created };
    });
  }

  @Can('rfqs', 'cancel')
  @Post('rfqs/:id/cancel')
  cancelRfq(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: RemarksDto) {
    return tx(async (db) => {
      const rfq = await findScoped<any>(db, user, 'rfqs', 'rfqs', 'cancel', id, true);
      if (!['draft', 'sent'].includes(rfq.status)) throw new ConflictException(`A ${rfq.status.replace(/_/g, ' ')} RFQ cannot be cancelled`);
      if (await one(db, `SELECT 1 FROM rfq_awards WHERE rfq_id = $1 LIMIT 1`, [id])) throw new ConflictException('Part of this RFQ is already awarded');
      await db.query(`UPDATE rfqs SET status = 'cancelled', version = version + 1 WHERE id = $1`, [id]);
      await docEvent(db, 'rfq', id, user, 'Cancelled', body.remarks);
      await audit(db, user, 'rfqs.cancel', 'rfqs', id, 'success', body.remarks);
      return { ok: true };
    });
  }

  /** PDF is the request sent to suppliers; the spreadsheet is the quotation comparison. */
  @Can('rfqs', 'export')
  @Get('rfqs/:id/export')
  async exportRfq(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string) {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const rfq = await findScoped<any>(pool, user, 'rfqs', 'rfqs', 'export', id);
    const { lines, quotes } = await comparison(pool, id);
    let report: TableReport;
    if (format === 'pdf') {
      report = {
        title: 'Request for quotation', number: rfq.number,
        fields: [['Quote by', rfq.due_date], ...(rfq.notes ? [['Notes', rfq.notes] as [string, string]] : []),
          ['Please quote', 'unit price excluding GST, quantity you can supply, delivery days, credit terms, freight and quality grade']],
        columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item', weight: 3 }, { key: 'unit_code', label: 'Unit' }, { key: 'quantity', label: 'Quantity', numeric: true }],
        rows: lines,
      };
    } else {
      const columns: TableReport['columns'] = [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item', weight: 2 }, { key: 'quantity', label: 'Quantity', numeric: true }];
      for (const quote of quotes) {
        columns.push({ key: `${quote.supplier_code}_price`, label: `${quote.supplier_code} price`, numeric: true }, { key: `${quote.supplier_code}_landed`, label: `${quote.supplier_code} landed`, numeric: true },
          { key: `${quote.supplier_code}_days`, label: `${quote.supplier_code} days`, numeric: true });
      }
      report = {
        title: 'Quotation comparison', number: rfq.number,
        fields: [['Landed cost', 'price plus the quote\'s freight and other charges, shared by line value; GST excluded'],
          ...quotes.map((q) => [q.supplier_code, `credit ${q.credit_days} days; terms: ${q.payment_terms ?? '—'}; quality: ${q.quality_note ?? '—'}`] as [string, string])],
        columns,
        rows: lines.map((line) => {
          const row: Record<string, string | number | null> = { sku: line.sku, name: line.name, quantity: line.quantity };
          for (const offer of line.offers) {
            row[`${offer.supplier_code}_price`] = offer.unit_price;
            row[`${offer.supplier_code}_landed`] = offer.landed_unit;
            row[`${offer.supplier_code}_days`] = offer.delivery_days;
          }
          return row;
        }),
      };
    }
    await audit(pool, user, 'rfqs.export', 'rfqs', id, 'success', null, { format });
    return format === 'pdf' ? attachment(`${rfq.number}.pdf`, 'application/pdf', await tablePdf(report)) : attachment(`${rfq.number}-comparison.xlsx`, XLSX_TYPE, await tableXlsx(report));
  }
}
