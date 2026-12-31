/** PUR-05 and PUR-06: goods receipt, quarantine, incoming inspection, supplier returns and replacements. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, Query, StreamableFile,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { allocateAccepted, lockStock, postLedger, refreshRequisition } from '../common/ledger';
import { nextNumber } from '../common/numbering';
import { DateOnly, NonNegativeQuantity, Quantity, Text } from '../common/validation';
import { branchPredicate, docEvent, mayBranch, notifyUsers, notifyWith, once, orderEvent, setting, usersWith } from '../common/workflow';

const D = (value: Decimal.Value) => new Decimal(value);

class GrnLineDto {
  @IsUUID() poLineId: string;
  @Quantity() quantity: string;
  @IsOptional() @Text(60) batchNo?: string;
  @IsOptional() @IsUUID() binId?: string;
  @IsOptional() @IsIn(['good', 'damaged', 'short', 'wrong_item']) condition?: string;
  @IsOptional() @Text(500) discrepancyNote?: string;
  /** The approved return this delivery replaces. */
  @IsOptional() @IsUUID() replacesReturnId?: string;
}
class GrnDto {
  @IsUUID() purchaseOrderId: string;
  @DateOnly() receivedOn: string;
  @IsOptional() @Text(60) deliveryNoteNo?: string;
  @IsOptional() @Text(1000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => GrnLineDto) lines: GrnLineDto[];
}
class InspectionDto {
  @NonNegativeQuantity() acceptedQty: string;
  @NonNegativeQuantity() rejectedQty: string;
  @IsOptional() @Text(100) defectType?: string;
  @IsOptional() @Text(1000) remarks?: string;
  @IsOptional() @IsObject() measurements?: Record<string, string | number>;
}
class ReturnDto {
  @IsUUID() grnLineId: string;
  @Quantity() quantity: string;
  @Text(500) reason: string;
  @IsBoolean() replacementRequired: boolean;
}
class RemarksDto {
  @IsOptional() @Text(1000) remarks?: string;
}
class CancelDto {
  @Text(1000) remarks: string;
}

const attachment = (name: string, type: string, body: Buffer) => new StreamableFile(body, { type, disposition: `attachment; filename="${name}"` });

/** Order status follows what has been accepted against every line. */
async function refreshOrderStatus(db: Db, poId: string) {
  const lines = await rows(db, `SELECT quantity, cancelled_qty, received_qty, accepted_qty FROM purchase_order_lines WHERE purchase_order_id = $1`, [poId]);
  const po = await one(db, `SELECT status FROM purchase_orders WHERE id = $1`, [poId]);
  if (!['issued', 'partially_received', 'received'].includes(po.status)) return;
  const complete = lines.every((line) => D(line.accepted_qty).plus(line.cancelled_qty).gte(line.quantity));
  const touched = lines.some((line) => D(line.received_qty).gt(0));
  await db.query(`UPDATE purchase_orders SET status = $2 WHERE id = $1`, [poId, complete ? 'received' : touched ? 'partially_received' : 'issued']);
}

async function refreshLinkedRequisitions(db: Db, poLineIds: string[]) {
  const requisitions = await rows(db,
    `SELECT DISTINCT l.requisition_id FROM po_line_allocations a JOIN purchase_requisition_lines l ON l.id = a.requisition_line_id WHERE a.po_line_id = ANY($1::uuid[])`, [poLineIds]);
  for (const row of requisitions) await refreshRequisition(db, row.requisition_id);
}

@Controller('receipts')
export class ReceiptsController {
  @Can('receipts', 'view')
  @Get()
  list(@User() user: CurrentUser, @Query('status') status?: string, @Query('q') q?: string, @Query('purchaseOrderId') purchaseOrderId?: string) {
    const params: unknown[] = [status || null, q ? `%${q}%` : null, purchaseOrderId || null];
    return rows(pool,
      `SELECT g.*, po.number AS po_number, s.name AS supplier_name, w.code AS warehouse_code, u.full_name AS created_name,
              (SELECT coalesce(sum(l.quantity),0) FROM grn_lines l WHERE l.grn_id = g.id) AS received_qty,
              (SELECT coalesce(sum(l.accepted_qty),0) FROM grn_lines l WHERE l.grn_id = g.id) AS accepted_qty,
              (SELECT coalesce(sum(l.rejected_qty),0) FROM grn_lines l WHERE l.grn_id = g.id) AS rejected_qty
         FROM grns g JOIN purchase_orders po ON po.id = g.purchase_order_id JOIN suppliers s ON s.id = g.supplier_id JOIN warehouses w ON w.id = g.warehouse_id JOIN users u ON u.id = g.created_by
        WHERE ($1::text IS NULL OR g.status = $1) AND ($2::text IS NULL OR g.number ILIKE $2 OR po.number ILIKE $2 OR s.name ILIKE $2)
          AND ($3::uuid IS NULL OR g.purchase_order_id = $3) AND ${scopeFilter(user, 'receipts', 'view', 'g', params)}
        ORDER BY g.created_at DESC LIMIT 300`, params);
  }

  /** Lines still waiting for inspection. */
  @Can('inspections', 'view')
  @Get('inspection-queue')
  queue(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = branchPredicate(user, 'inspections', 'view', 'g.branch_id', params);
    return rows(pool,
      `SELECT l.id, l.line_no, l.quantity, l.accepted_qty, l.rejected_qty, l.quantity - l.accepted_qty - l.rejected_qty AS pending_qty, l.batch_no, l.condition, l.discrepancy_note,
              g.id AS grn_id, g.number AS grn_number, g.received_on, g.created_by, po.number AS po_number, s.name AS supplier_name, p.sku, p.name AS product_name, p.unit_code
         FROM grn_lines l JOIN grns g ON g.id = l.grn_id AND g.status = 'posted' JOIN purchase_orders po ON po.id = g.purchase_order_id
         JOIN suppliers s ON s.id = g.supplier_id JOIN products p ON p.id = l.product_id
        WHERE l.quantity - l.accepted_qty - l.rejected_qty > 0 AND ${scope} ORDER BY g.received_on, g.number, l.line_no`, params);
  }

  @Can('inspections', 'view')
  @Get('inspections')
  inspections(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = branchPredicate(user, 'inspections', 'view', 'g.branch_id', params);
    return rows(pool,
      `SELECT i.*, u.full_name AS inspector, g.number AS grn_number, p.sku, p.name AS product_name, po.number AS po_number
         FROM incoming_inspections i JOIN users u ON u.id = i.inspector_id JOIN grn_lines l ON l.id = i.grn_line_id JOIN grns g ON g.id = l.grn_id
         JOIN products p ON p.id = l.product_id JOIN purchase_orders po ON po.id = g.purchase_order_id WHERE ${scope} ORDER BY i.inspected_at DESC LIMIT 300`, params);
  }

  @Can('receipts', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const grn = await findScoped<any>(pool, user, 'grns', 'receipts', 'view', id);
    const lines = await rows(pool,
      `SELECT l.*, p.sku, p.name, p.unit_code, b.code AS bin_code, pl.quantity AS ordered_qty, pl.unit_price, l.quantity - l.accepted_qty - l.rejected_qty AS pending_qty,
              coalesce((SELECT sum(r.quantity) FROM supplier_returns r WHERE r.grn_line_id = l.id AND r.status IN ('pending_approval','approved')), 0) AS returned_qty
         FROM grn_lines l JOIN products p ON p.id = l.product_id JOIN purchase_order_lines pl ON pl.id = l.po_line_id LEFT JOIN bins b ON b.id = l.bin_id
        WHERE l.grn_id = $1 ORDER BY l.line_no`, [id]);
    const lineIds = lines.map((line) => line.id);
    const untouched = lines.every((line) => D(line.accepted_qty).isZero() && D(line.rejected_qty).isZero());
    return {
      ...grn,
      po_number: (await one(pool, `SELECT number FROM purchase_orders WHERE id = $1`, [grn.purchase_order_id])).number,
      supplier_name: (await one(pool, `SELECT name FROM suppliers WHERE id = $1`, [grn.supplier_id])).name,
      warehouse_code: (await one(pool, `SELECT code FROM warehouses WHERE id = $1`, [grn.warehouse_id])).code,
      lines,
      inspections: await rows(pool,
        `SELECT i.*, u.full_name AS inspector FROM incoming_inspections i JOIN users u ON u.id = i.inspector_id WHERE i.grn_line_id = ANY($1::uuid[]) ORDER BY i.inspected_at`, [lineIds]),
      returns: await rows(pool, `SELECT id, number, grn_line_id, quantity, replaced_qty, status, replacement_required FROM supplier_returns WHERE grn_line_id = ANY($1::uuid[]) ORDER BY created_at`, [lineIds]),
      events: await rows(pool, `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'grn' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: {
        cancel: {
          allowed: grn.status === 'posted' && untouched && !!user.permissions['receipts:cancel'] && mayBranch(user, 'receipts', 'cancel', grn.branch_id),
          reason: grn.status !== 'posted' ? 'Already cancelled' : !untouched ? 'Inspection has started; reject the goods and return them instead' : 'You do not have permission',
        },
      },
    };
  }

  /**
   * Books a delivery into quarantine. Stock stays unusable until inspected. A line cannot take more than the order still expects
   * (accepted and awaiting-inspection quantities count; rejected quantities do not), plus the configured over-receipt tolerance.
   */
  @Can('receipts', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: GrnDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'receipts.create', async (db) => {
      const po = await findScoped<any>(db, user, 'purchase_orders', 'receipts', 'create', body.purchaseOrderId, true);
      if (!['issued', 'partially_received'].includes(po.status)) throw new ConflictException(`Goods can only be received against an issued order; this one is ${po.status.replace(/_/g, ' ')}`);
      const tolerance = D(await setting<number>(db, 'over_receipt_pct', 0));
      const grn = await insert(db, 'grns', {
        number: await nextNumber(db, 'grn'), purchase_order_id: po.id, supplier_id: po.supplier_id, warehouse_id: po.warehouse_id, branch_id: po.branch_id,
        owner_id: user.id, received_on: body.receivedOn, delivery_note_no: body.deliveryNoteNo ?? null, notes: body.notes ?? null, created_by: user.id,
      });
      const seen = new Map<string, Decimal>();
      for (const [index, line] of body.lines.entries()) {
        const poLine = await one(db,
          `SELECT l.*, p.sku, p.track_batches FROM purchase_order_lines l JOIN products p ON p.id = l.product_id WHERE l.id = $1 AND l.purchase_order_id = $2 FOR UPDATE OF l`, [line.poLineId, po.id]);
        if (!poLine) throw new BadRequestException(`Line ${index + 1} does not belong to this order`);
        const batchNo = line.batchNo ?? '';
        if (poLine.track_batches && !batchNo) throw new BadRequestException(`Line ${index + 1}: ${poLine.sku} is batch tracked; enter the batch or lot`);
        if (line.binId && !(await one(db, `SELECT 1 FROM bins WHERE id = $1 AND warehouse_id = $2 AND is_active`, [line.binId, po.warehouse_id]))) {
          throw new BadRequestException(`Line ${index + 1}: the bin is not in the delivery warehouse`);
        }
        const pendingQc = D(poLine.received_qty).minus(poLine.accepted_qty).minus(poLine.rejected_qty);
        const already = seen.get(poLine.id) ?? D(0);
        const ordered = D(poLine.quantity).minus(poLine.cancelled_qty);
        const room = ordered.times(D(100).plus(tolerance)).div(100).minus(poLine.accepted_qty).minus(pendingQc).minus(already);
        if (D(line.quantity).gt(room)) {
          throw new BadRequestException(`Line ${index + 1}: ${poLine.sku} can take at most ${Decimal.max(0, room).toFixed(3)} more (ordered ${ordered.toFixed(3)}, accepted ${poLine.accepted_qty}, awaiting inspection ${pendingQc.toFixed(3)})`);
        }
        seen.set(poLine.id, already.plus(line.quantity));
        if (line.replacesReturnId) {
          const returned = await one(db, `SELECT * FROM supplier_returns WHERE id = $1 FOR UPDATE`, [line.replacesReturnId]);
          if (!returned || returned.po_line_id !== poLine.id || returned.status !== 'approved' || !returned.replacement_required) {
            throw new BadRequestException(`Line ${index + 1}: that is not an approved return awaiting replacement on this order line`);
          }
          const open = D(returned.quantity).minus(returned.replaced_qty);
          if (open.lte(0)) throw new ConflictException(`Line ${index + 1}: that return has already been fully replaced`);
          await db.query(`UPDATE supplier_returns SET replaced_qty = replaced_qty + $2 WHERE id = $1`, [returned.id, Decimal.min(open, line.quantity).toFixed(3)]);
        }
        const row = await insert(db, 'grn_lines', {
          grn_id: grn.id, line_no: index + 1, po_line_id: poLine.id, product_id: poLine.product_id, bin_id: line.binId ?? null, batch_no: batchNo, quantity: line.quantity,
          condition: line.condition ?? 'good', discrepancy_note: line.discrepancyNote ?? null, replaces_return_id: line.replacesReturnId ?? null,
        });
        await lockStock(db, [[poLine.product_id, po.warehouse_id]]);
        await postLedger(db, user, {
          txnType: 'receipt', productId: poLine.product_id, warehouseId: po.warehouse_id, binId: line.binId, batchNo, status: 'quarantine', quantity: line.quantity,
          unitCost: poLine.unit_price, referenceType: 'grn_line', referenceId: grn.id, referenceLineId: row.id, remarks: `${grn.number} against ${po.number}`,
        });
        await db.query(`UPDATE purchase_order_lines SET received_qty = received_qty + $2 WHERE id = $1`, [poLine.id, line.quantity]);
      }
      await refreshOrderStatus(db, po.id);
      await docEvent(db, 'grn', grn.id, user, 'Received into quarantine', body.notes);
      await docEvent(db, 'purchase_order', po.id, user, `${grn.number} received`);
      await audit(db, user, 'receipts.create', 'grns', grn.id, 'success', null, { purchaseOrder: po.number, lines: body.lines.length });
      await notifyWith(db, 'inspections', 'create', po.branch_id, `${grn.number} is waiting for incoming inspection`, '/purchasing/inspections', [user.id]);
      return { id: grn.id, number: grn.number };
    });
  }

  /** Only possible before any inspection: the quarantine receipt is reversed in the ledger, not deleted. */
  @Can('receipts', 'cancel')
  @Post(':id/cancel')
  cancel(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelDto) {
    return tx(async (db) => {
      const grn = await findScoped<any>(db, user, 'grns', 'receipts', 'cancel', id, true);
      if (grn.status !== 'posted') throw new ConflictException('This receipt is already cancelled');
      const lines = await rows(db, `SELECT * FROM grn_lines WHERE grn_id = $1 FOR UPDATE`, [id]);
      if (lines.some((line) => D(line.accepted_qty).gt(0) || D(line.rejected_qty).gt(0))) throw new ConflictException('Inspection has started; reject the goods and return them instead');
      await db.query(`SELECT 1 FROM purchase_orders WHERE id = $1 FOR UPDATE`, [grn.purchase_order_id]);
      for (const line of lines) {
        await lockStock(db, [[line.product_id, grn.warehouse_id]]);
        const original = await one(db, `SELECT * FROM stock_ledger WHERE reference_type = 'grn_line' AND reference_line_id = $1 AND txn_type = 'receipt'`, [line.id]);
        await postLedger(db, user, {
          txnType: 'reversal', productId: line.product_id, warehouseId: grn.warehouse_id, binId: line.bin_id, batchNo: line.batch_no, status: 'quarantine',
          quantity: D(line.quantity).negated().toString(), referenceType: 'grn_line', referenceId: grn.id, referenceLineId: line.id, reversesId: Number(original.id), remarks: body.remarks,
        });
        await db.query(`UPDATE purchase_order_lines SET received_qty = received_qty - $2 WHERE id = $1`, [line.po_line_id, line.quantity]);
        if (line.replaces_return_id) {
          await db.query(`UPDATE supplier_returns SET replaced_qty = greatest(replaced_qty - $2, 0) WHERE id = $1`, [line.replaces_return_id, line.quantity]);
        }
      }
      await db.query(`UPDATE grns SET status = 'cancelled' WHERE id = $1`, [id]);
      await refreshOrderStatus(db, grn.purchase_order_id);
      await docEvent(db, 'grn', id, user, 'Cancelled and reversed', body.remarks);
      await audit(db, user, 'receipts.cancel', 'grns', id, 'success', body.remarks);
      return { ok: true };
    });
  }

  @Can('receipts', 'export')
  @Get(':id/export')
  async export(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string) {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const grn = await findScoped<any>(pool, user, 'grns', 'receipts', 'export', id);
    const header = await one(pool, `SELECT po.number AS po_number, s.name AS supplier_name, w.code AS warehouse_code FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id JOIN warehouses w ON w.id = po.warehouse_id WHERE po.id = $1`, [grn.purchase_order_id]);
    const lines = await rows(pool,
      `SELECT l.*, p.sku, p.name, b.code AS bin_code, l.quantity - l.accepted_qty - l.rejected_qty AS pending_qty FROM grn_lines l JOIN products p ON p.id = l.product_id LEFT JOIN bins b ON b.id = l.bin_id
        WHERE l.grn_id = $1 ORDER BY l.line_no`, [id]);
    const report: TableReport = {
      title: 'Goods receipt note', number: grn.number,
      fields: [['Purchase order', header.po_number], ['Supplier', header.supplier_name], ['Received on', grn.received_on], ['Warehouse', header.warehouse_code],
        ...(grn.delivery_note_no ? [['Delivery note', grn.delivery_note_no] as [string, string]] : []), ['Status', grn.status]],
      columns: [
        { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item', weight: 2 }, { key: 'batch_no', label: 'Batch' }, { key: 'bin_code', label: 'Bin' }, { key: 'condition', label: 'Condition' },
        { key: 'quantity', label: 'Received', numeric: true }, { key: 'accepted_qty', label: 'Accepted', numeric: true }, { key: 'rejected_qty', label: 'Rejected', numeric: true },
        { key: 'pending_qty', label: 'Awaiting QC', numeric: true }, { key: 'discrepancy_note', label: 'Discrepancy', weight: 2 },
      ],
      rows: lines, notes: grn.notes,
    };
    await audit(pool, user, 'receipts.export', 'grns', id, 'success', null, { format });
    return format === 'pdf' ? attachment(`${grn.number}.pdf`, 'application/pdf', await tablePdf(report)) : attachment(`${grn.number}.xlsx`, XLSX_TYPE, await tableXlsx(report));
  }
}

@Controller('inspections')
export class InspectionsController {
  /**
   * Records what passed and what failed. Passed goods become usable stock and are reserved for the orders they were bought for;
   * failed goods are held as rejected and can never be issued. The person who received the delivery cannot inspect it.
   */
  @Can('inspections', 'create')
  @Post('lines/:lineId')
  async record(@User() user: CurrentUser, @Param('lineId', ParseUUIDPipe) lineId: string, @Body() body: InspectionDto, @Headers('idempotency-key') key?: string) {
    const outcome = await once(user, key, `inspections.record.${lineId}`, async (db) => {
      const line = await one(db,
        `SELECT l.*, g.branch_id, g.created_by AS received_by, g.warehouse_id, g.status AS grn_status, g.number AS grn_number, g.purchase_order_id
           FROM grn_lines l JOIN grns g ON g.id = l.grn_id WHERE l.id = $1 FOR UPDATE OF l`, [lineId]);
      if (!line || !mayBranch(user, 'inspections', 'view', line.branch_id)) throw new NotFoundException('Receipt line not found');
      if (!mayBranch(user, 'inspections', 'create', line.branch_id)) throw new ForbiddenException('You cannot inspect goods in this branch');
      if (line.grn_status !== 'posted') throw new ConflictException('This receipt was cancelled');
      if (line.received_by === user.id) return { denied: 'You received this delivery, so another person must inspect it' };
      const accepted = D(body.acceptedQty);
      const rejected = D(body.rejectedQty);
      const pending = D(line.quantity).minus(line.accepted_qty).minus(line.rejected_qty);
      if (accepted.plus(rejected).lte(0)) throw new BadRequestException('Enter an accepted or a rejected quantity');
      if (accepted.plus(rejected).gt(pending)) throw new BadRequestException(`Only ${pending.toFixed(3)} is still waiting for inspection`);
      if (rejected.gt(0) && !body.defectType) throw new BadRequestException('Name the defect for rejected goods');
      await db.query(`SELECT 1 FROM purchase_orders WHERE id = $1 FOR UPDATE`, [line.purchase_order_id]);
      const poLine = await one(db, `SELECT * FROM purchase_order_lines WHERE id = $1 FOR UPDATE`, [line.po_line_id]);
      await lockStock(db, [[line.product_id, line.warehouse_id]]);
      const move = async (quantity: Decimal, to: 'available' | 'rejected', txn: string) => {
        const out = await postLedger(db, user, {
          txnType: txn, productId: line.product_id, warehouseId: line.warehouse_id, binId: line.bin_id, batchNo: line.batch_no, status: 'quarantine',
          quantity: quantity.negated().toString(), referenceType: 'grn_line', referenceId: line.grn_id, referenceLineId: line.id, remarks: body.remarks,
        });
        await postLedger(db, user, {
          txnType: txn, productId: line.product_id, warehouseId: line.warehouse_id, binId: line.bin_id, batchNo: line.batch_no, status: to,
          quantity: quantity.toString(), unitCost: out.unit_cost, referenceType: 'grn_line', referenceId: line.grn_id, referenceLineId: line.id, groupId: out.group_id, remarks: body.remarks,
        });
      };
      if (accepted.gt(0)) await move(accepted, 'available', 'qc_release');
      if (rejected.gt(0)) await move(rejected, 'rejected', 'qc_reject');
      const inspection = await insert(db, 'incoming_inspections', {
        grn_line_id: lineId, inspector_id: user.id, accepted_qty: accepted.toFixed(3), rejected_qty: rejected.toFixed(3),
        defect_type: body.defectType ?? null, remarks: body.remarks ?? null, measurements: body.measurements ? JSON.stringify(body.measurements) : null,
      });
      await db.query(`UPDATE grn_lines SET accepted_qty = accepted_qty + $2, rejected_qty = rejected_qty + $3 WHERE id = $1`, [lineId, accepted.toFixed(3), rejected.toFixed(3)]);
      await db.query(`UPDATE purchase_order_lines SET accepted_qty = accepted_qty + $2, rejected_qty = rejected_qty + $3 WHERE id = $1`, [poLine.id, accepted.toFixed(3), rejected.toFixed(3)]);
      await refreshOrderStatus(db, line.purchase_order_id);

      let allocated = D(0);
      if (accepted.gt(0)) {
        const result = await allocateAccepted(db, user, poLine.id, lineId, line.warehouse_id, line.product_id, accepted);
        allocated = result.allocated;
        const perOrder = new Map<string, Decimal>();
        for (const reservation of result.reservations) perOrder.set(reservation.sales_order_id, (perOrder.get(reservation.sales_order_id) ?? D(0)).plus(reservation.quantity));
        for (const [orderId, quantity] of perOrder) {
          await orderEvent(db, user, orderId, 'Quality', 'Purchased material accepted and reserved', `${quantity.toFixed(3)} passed incoming inspection (${line.grn_number})`, 'incoming_inspection', inspection.id);
        }
      }
      await refreshLinkedRequisitions(db, [poLine.id]);
      await docEvent(db, 'grn', line.grn_id, user, 'Inspected', `${accepted.toFixed(3)} accepted, ${rejected.toFixed(3)} rejected${body.defectType ? ` (${body.defectType})` : ''}`);
      await audit(db, user, 'inspections.record', 'grn_lines', lineId, 'success', body.remarks, { accepted: accepted.toFixed(3), rejected: rejected.toFixed(3), defect: body.defectType });
      if (rejected.gt(0)) {
        const po = await one(db, `SELECT owner_id, number, branch_id FROM purchase_orders WHERE id = $1`, [line.purchase_order_id]);
        const managers = await usersWith(db, 'supplier_returns', 'approve', po.branch_id, [user.id]);
        await notifyUsers(db, [po.owner_id, ...managers], `${rejected.toFixed(3)} rejected on ${line.grn_number}: return or ask for replacement`, `/purchasing/receipts/${line.grn_id}`);
      }
      return { denied: undefined, id: inspection.id, accepted: accepted.toFixed(3), rejected: rejected.toFixed(3), reservedForOrders: allocated.toFixed(3) };
    });
    if (outcome.denied) {
      await audit(pool, user, 'inspections.record', 'grn_lines', lineId, 'denied', outcome.denied);
      throw new ForbiddenException(outcome.denied);
    }
    return outcome;
  }
}

@Controller('supplier-returns')
export class SupplierReturnsController {
  @Can('supplier_returns', 'view')
  @Get()
  list(@User() user: CurrentUser, @Query('status') status?: string) {
    const params: unknown[] = [status || null];
    return rows(pool,
      `SELECT r.*, s.name AS supplier_name, g.number AS grn_number, p.sku, po.number AS po_number, u.full_name AS created_name
         FROM supplier_returns r JOIN suppliers s ON s.id = r.supplier_id JOIN grn_lines l ON l.id = r.grn_line_id JOIN grns g ON g.id = l.grn_id
         JOIN products p ON p.id = l.product_id JOIN purchase_orders po ON po.id = g.purchase_order_id JOIN users u ON u.id = r.created_by
        WHERE ($1::text IS NULL OR r.status = $1) AND ${scopeFilter(user, 'supplier_returns', 'view', 'r', params)} ORDER BY r.created_at DESC LIMIT 300`, params);
  }

  @Can('supplier_returns', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const ret = await findScoped<any>(pool, user, 'supplier_returns', 'supplier_returns', 'view', id);
    const mine = ret.created_by === user.id;
    const pending = ret.status === 'pending_approval';
    const may = (action: string) => pending && mayBranch(user, 'supplier_returns', action, ret.branch_id);
    return {
      ...ret,
      supplier_name: (await one(pool, `SELECT name FROM suppliers WHERE id = $1`, [ret.supplier_id])).name,
      line: await one(pool,
        `SELECT l.*, p.sku, p.name, g.number AS grn_number, g.id AS grn_id, po.number AS po_number, po.id AS po_id
           FROM grn_lines l JOIN grns g ON g.id = l.grn_id JOIN products p ON p.id = l.product_id JOIN purchase_orders po ON po.id = g.purchase_order_id WHERE l.id = $1`, [ret.grn_line_id]),
      replacements: await rows(pool,
        `SELECT g.id, g.number, l.quantity FROM grn_lines l JOIN grns g ON g.id = l.grn_id WHERE l.replaces_return_id = $1 AND g.status = 'posted' ORDER BY g.created_at`, [id]),
      events: await rows(pool, `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'supplier_return' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: {
        approve: { allowed: may('approve') && !mine, reason: !pending ? `Not available while ${ret.status.replace(/_/g, ' ')}` : mine ? 'You cannot approve a return you raised' : 'You do not have permission' },
        reject: { allowed: may('reject') && !mine, reason: !pending ? `Not available while ${ret.status.replace(/_/g, ' ')}` : mine ? 'You cannot decide a return you raised' : 'You do not have permission' },
        cancel: { allowed: pending && (mine || may('cancel')), reason: !pending ? `Not available while ${ret.status.replace(/_/g, ' ')}` : undefined },
      },
    };
  }

  /** Rejected goods go back to the supplier only after a second person approves the return. */
  @Can('supplier_returns', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: ReturnDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'supplier_returns.create', async (db) => {
      const line = await one(db,
        `SELECT l.*, g.branch_id, g.warehouse_id, g.supplier_id, g.status AS grn_status, g.number AS grn_number FROM grn_lines l JOIN grns g ON g.id = l.grn_id WHERE l.id = $1 FOR UPDATE OF l`, [body.grnLineId]);
      if (!line || !mayBranch(user, 'supplier_returns', 'view', line.branch_id)) throw new NotFoundException('Receipt line not found');
      if (!mayBranch(user, 'supplier_returns', 'create', line.branch_id)) throw new ForbiddenException('You cannot raise returns in this branch');
      const open = D((await one(db, `SELECT coalesce(sum(quantity),0) AS quantity FROM supplier_returns WHERE grn_line_id = $1 AND status IN ('pending_approval','approved')`, [line.id])).quantity);
      const available = D(line.rejected_qty).minus(open);
      if (D(body.quantity).gt(available)) throw new BadRequestException(`Only ${Decimal.max(0, available).toFixed(3)} rejected on this line can still be returned`);
      const ret = await insert(db, 'supplier_returns', {
        number: await nextNumber(db, 'supplier_return'), grn_line_id: line.id, po_line_id: line.po_line_id, supplier_id: line.supplier_id, warehouse_id: line.warehouse_id,
        branch_id: line.branch_id, owner_id: user.id, quantity: body.quantity, reason: body.reason, replacement_required: body.replacementRequired, created_by: user.id,
      });
      await docEvent(db, 'supplier_return', ret.id, user, 'Raised; awaiting approval', body.reason);
      await audit(db, user, 'supplier_returns.create', 'supplier_returns', ret.id, 'success', body.reason, { grn: line.grn_number, quantity: body.quantity });
      await notifyWith(db, 'supplier_returns', 'approve', line.branch_id, `${ret.number} (return to supplier) is waiting for approval`, `/purchasing/returns/${ret.id}`, [user.id]);
      return { id: ret.id, number: ret.number };
    });
  }

  @Can('supplier_returns', 'approve')
  @Post(':id/approve')
  async approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: RemarksDto) {
    const outcome = await tx(async (db) => {
      const ret = await one(db, `SELECT * FROM supplier_returns WHERE id = $1 FOR UPDATE`, [id]);
      if (!ret || !mayBranch(user, 'supplier_returns', 'view', ret.branch_id)) throw new NotFoundException('Return not found');
      if (ret.status !== 'pending_approval') throw new ConflictException(`This return is already ${ret.status.replace(/_/g, ' ')}`);
      if (!mayBranch(user, 'supplier_returns', 'approve', ret.branch_id)) throw new ForbiddenException('You cannot approve returns in this branch');
      if (ret.created_by === user.id) return { denied: 'You cannot approve a return you raised' };
      const line = await one(db, `SELECT * FROM grn_lines WHERE id = $1 FOR UPDATE`, [ret.grn_line_id]);
      await lockStock(db, [[line.product_id, ret.warehouse_id]]);
      await postLedger(db, user, {
        txnType: 'return_supplier', productId: line.product_id, warehouseId: ret.warehouse_id, binId: line.bin_id, batchNo: line.batch_no, status: 'rejected',
        quantity: D(ret.quantity).negated().toString(), referenceType: 'supplier_return', referenceId: ret.id, referenceLineId: line.id, remarks: ret.reason,
      });
      await db.query(`UPDATE purchase_order_lines SET returned_qty = returned_qty + $2 WHERE id = $1`, [ret.po_line_id, ret.quantity]);
      await db.query(`UPDATE supplier_returns SET status = 'approved', decided_by = $2, decided_at = now(), decision_remarks = $3 WHERE id = $1`, [id, user.id, body.remarks ?? null]);
      await docEvent(db, 'supplier_return', id, user, 'Approved; stock returned to supplier', body.remarks);
      await audit(db, user, 'supplier_returns.approve', 'supplier_returns', id, 'success', body.remarks, { quantity: ret.quantity, replacement: ret.replacement_required });
      await notifyUsers(db, [ret.owner_id], `${ret.number} was approved${ret.replacement_required ? '; ask the supplier for a replacement' : ''}`, `/purchasing/returns/${id}`);
      return { denied: undefined };
    });
    if (outcome.denied) {
      await audit(pool, user, 'supplier_returns.approve', 'supplier_returns', id, 'denied', outcome.denied);
      throw new ForbiddenException(outcome.denied);
    }
    return { ok: true };
  }

  @Can('supplier_returns', 'reject')
  @Post(':id/reject')
  async reject(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: RemarksDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason for rejection');
    const outcome = await tx(async (db) => {
      const ret = await one(db, `SELECT * FROM supplier_returns WHERE id = $1 FOR UPDATE`, [id]);
      if (!ret || !mayBranch(user, 'supplier_returns', 'view', ret.branch_id)) throw new NotFoundException('Return not found');
      if (ret.status !== 'pending_approval') throw new ConflictException(`This return is already ${ret.status.replace(/_/g, ' ')}`);
      if (!mayBranch(user, 'supplier_returns', 'reject', ret.branch_id)) throw new ForbiddenException('You cannot reject returns in this branch');
      if (ret.created_by === user.id) return { denied: 'You cannot decide a return you raised' };
      await db.query(`UPDATE supplier_returns SET status = 'rejected', decided_by = $2, decided_at = now(), decision_remarks = $3 WHERE id = $1`, [id, user.id, body.remarks]);
      await docEvent(db, 'supplier_return', id, user, 'Rejected', body.remarks);
      await audit(db, user, 'supplier_returns.reject', 'supplier_returns', id, 'success', body.remarks);
      return { denied: undefined };
    });
    if (outcome.denied) {
      await audit(pool, user, 'supplier_returns.reject', 'supplier_returns', id, 'denied', outcome.denied);
      throw new ForbiddenException(outcome.denied);
    }
    return { ok: true };
  }

  @Can('supplier_returns', 'create')
  @Post(':id/cancel')
  cancel(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: RemarksDto) {
    return tx(async (db) => {
      const ret = await one(db, `SELECT * FROM supplier_returns WHERE id = $1 FOR UPDATE`, [id]);
      if (!ret || !mayBranch(user, 'supplier_returns', 'view', ret.branch_id)) throw new NotFoundException('Return not found');
      if (ret.status !== 'pending_approval') throw new ConflictException(`This return is already ${ret.status.replace(/_/g, ' ')}`);
      if (ret.created_by !== user.id && !mayBranch(user, 'supplier_returns', 'cancel', ret.branch_id)) throw new ForbiddenException('Only the person who raised it or a manager can cancel it');
      await db.query(`UPDATE supplier_returns SET status = 'cancelled' WHERE id = $1`, [id]);
      await docEvent(db, 'supplier_return', id, user, 'Cancelled', body.remarks);
      await audit(db, user, 'supplier_returns.cancel', 'supplier_returns', id, 'success', body.remarks);
      return { ok: true };
    });
  }

  @Can('supplier_returns', 'export')
  @Get(':id/export')
  async export(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string) {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const ret = await findScoped<any>(pool, user, 'supplier_returns', 'supplier_returns', 'export', id);
    const line = await one(pool,
      `SELECT l.batch_no, p.sku, p.name, g.number AS grn_number, po.number AS po_number, s.name AS supplier_name
         FROM grn_lines l JOIN grns g ON g.id = l.grn_id JOIN products p ON p.id = l.product_id JOIN purchase_orders po ON po.id = g.purchase_order_id JOIN suppliers s ON s.id = g.supplier_id WHERE l.id = $1`, [ret.grn_line_id]);
    const report: TableReport = {
      title: 'Return to supplier', number: ret.number,
      fields: [['Supplier', line.supplier_name], ['Purchase order', line.po_number], ['Receipt', line.grn_number], ['Reason', ret.reason], ['Replacement required', ret.replacement_required ? 'Yes' : 'No'], ['Status', ret.status.replace(/_/g, ' ')]],
      columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item', weight: 2 }, { key: 'batch_no', label: 'Batch' }, { key: 'quantity', label: 'Quantity returned', numeric: true }, { key: 'replaced_qty', label: 'Replaced', numeric: true }],
      rows: [{ ...line, quantity: ret.quantity, replaced_qty: ret.replaced_qty }],
    };
    await audit(pool, user, 'supplier_returns.export', 'supplier_returns', id, 'success', null, { format });
    return format === 'pdf' ? attachment(`${ret.number}.pdf`, 'application/pdf', await tablePdf(report)) : attachment(`${ret.number}.xlsx`, XLSX_TYPE, await tableXlsx(report));
  }
}
