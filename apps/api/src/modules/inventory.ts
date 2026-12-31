/** INV-01 to INV-03: stock ledger, balances, transactions, exceptions, reorder alerts, labels and scanning. */
import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Headers, NotFoundException,
  Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsInt, IsUUID, Min, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Can, CurrentUser, User } from '../common/access';
import { audit } from '../common/audit';
import { codePng, labelsPdf, tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { Db, insert, one, pool, rows, tx } from '../common/db';
import { availability, checkReorder, issueFromReservation, lockStock, pickStock, postLedger, qty } from '../common/ledger';
import { nextNumber } from '../common/numbering';
import { Cost, NonNegativeQuantity, Quantity, SignedQuantity, Text } from '../common/validation';
import { branchPredicate, docEvent, mayBranch, notifyWith, once, orderEvent } from '../common/workflow';

const D = (value: Decimal.Value) => new Decimal(value);

class BinDto {
  @IsUUID() warehouseId: string;
  @Text(30) code: string;
  @IsOptional() @Text() name?: string;
}
class BinUpdateDto {
  @IsOptional() @Text() name?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class ReorderDto {
  @IsUUID() productId: string;
  @IsUUID() warehouseId: string;
  @NonNegativeQuantity() minQty: string;
  @Quantity() reorderQty: string;
}
class IssueDto {
  @IsUUID() reservationId: string;
  @Quantity() quantity: string;
  @IsOptional() @Text(500) remarks?: string;
}
class ReturnToStockDto {
  @IsUUID() reservationId: string;
  @Quantity() quantity: string;
  @IsOptional() @IsUUID() binId?: string;
  @Text(500) remarks: string;
}
class TransferLineDto {
  @IsUUID() productId: string;
  @Quantity() quantity: string;
  @IsOptional() @IsUUID() fromBinId?: string;
  @IsOptional() @IsUUID() toBinId?: string;
  @IsOptional() @Text(60) batchNo?: string;
}
class TransferDto {
  @IsUUID() fromWarehouseId: string;
  @IsUUID() toWarehouseId: string;
  @IsOptional() @Text(500) remarks?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TransferLineDto) lines: TransferLineDto[];
}
class AdjustmentLineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() binId?: string;
  @IsOptional() @Text(60) batchNo?: string;
  /** Signed change for adjustments, wastage and opening balances. */
  @IsOptional() @SignedQuantity() quantity?: string;
  /** The physical count, for counts. */
  @IsOptional() @NonNegativeQuantity() countedQty?: string;
  @IsOptional() @Cost() unitCost?: string;
}
class AdjustmentDto {
  @IsIn(['adjustment', 'wastage', 'opening', 'count']) kind: string;
  @IsUUID() warehouseId: string;
  @Text(1000) reason: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => AdjustmentLineDto) lines: AdjustmentLineDto[];
}
class DecisionDto {
  @IsInt() @Min(1) version: number;
  @IsOptional() @Text(1000) remarks?: string;
}

export const warehouseOf = async (db: Db, id: string) => {
  const warehouse = await one(db, `SELECT * FROM warehouses WHERE id = $1`, [id]);
  if (!warehouse) throw new BadRequestException('Warehouse not found');
  return warehouse;
};

async function binIn(db: Db, binId: string | undefined | null, warehouseId: string) {
  if (!binId) return;
  if (!(await one(db, `SELECT 1 FROM bins WHERE id = $1 AND warehouse_id = $2 AND is_active`, [binId, warehouseId]))) {
    throw new BadRequestException('The bin does not belong to that warehouse');
  }
}

/** Stock position per product and warehouse, within the caller's branches. */
export function stockPosition(user: CurrentUser, filters: { q?: string; warehouseId?: string; itemType?: string; low?: string; productId?: string }, action: 'view' | 'export' = 'view') {
  const params: unknown[] = [filters.q ? `%${filters.q}%` : null, filters.warehouseId || null, filters.itemType || null, filters.productId || null];
  const scope = branchPredicate(user, 'stock', action, 'w.branch_id', params);
  return rows(pool,
    `WITH bal AS (
       SELECT product_id, warehouse_id,
              coalesce(sum(quantity) FILTER (WHERE stock_status = 'available'), 0) AS on_hand,
              coalesce(sum(quantity) FILTER (WHERE stock_status = 'quarantine'), 0) AS quarantine,
              coalesce(sum(quantity) FILTER (WHERE stock_status = 'rejected'), 0) AS rejected,
              coalesce(sum(value) FILTER (WHERE stock_status = 'available'), 0) AS value,
              coalesce(sum(value) FILTER (WHERE stock_status = 'quarantine'), 0) AS quarantine_value
         FROM stock_balances GROUP BY 1, 2),
     res AS (
       SELECT product_id, warehouse_id, sum(quantity - issued_qty - released_qty) AS reserved
         FROM stock_reservations WHERE status = 'active' GROUP BY 1, 2),
     keys AS (SELECT product_id, warehouse_id FROM bal UNION SELECT product_id, warehouse_id FROM res UNION SELECT product_id, warehouse_id FROM reorder_levels)
     SELECT p.id AS product_id, p.sku, p.name, p.item_type, p.unit_code, w.id AS warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
            coalesce(b.on_hand, 0) AS on_hand, coalesce(b.quarantine, 0) AS quarantine, coalesce(b.rejected, 0) AS rejected,
            coalesce(r.reserved, 0) AS reserved, greatest(coalesce(b.on_hand, 0) - coalesce(r.reserved, 0), 0) AS free,
            coalesce(b.value, 0) AS value, coalesce(b.quarantine_value, 0) AS quarantine_value,
            CASE WHEN coalesce(b.on_hand, 0) > 0 THEN round(b.value / b.on_hand, 4) ELSE 0 END AS average_cost,
            l.min_qty, l.reorder_qty
       FROM keys k JOIN products p ON p.id = k.product_id JOIN warehouses w ON w.id = k.warehouse_id
       LEFT JOIN bal b USING (product_id, warehouse_id) LEFT JOIN res r USING (product_id, warehouse_id)
       LEFT JOIN reorder_levels l USING (product_id, warehouse_id)
      WHERE ($1::text IS NULL OR p.sku ILIKE $1 OR p.name ILIKE $1) AND ($2::uuid IS NULL OR w.id = $2)
        AND ($3::text IS NULL OR p.item_type = $3) AND ($4::uuid IS NULL OR p.id = $4) AND ${scope}
        ${filters.low === 'true' ? 'AND l.min_qty IS NOT NULL AND greatest(coalesce(b.on_hand, 0) - coalesce(r.reserved, 0), 0) < l.min_qty' : ''}
      ORDER BY p.sku, w.code`, params);
}

export function ledgerRows(user: CurrentUser, f: Record<string, string | undefined>, action: 'view' | 'export' = 'view') {
  const params: unknown[] = [f.productId || null, f.warehouseId || null, f.type || null, f.salesOrderId || null, f.from || null, f.to || null,
    Math.min(Number(f.limit) || 100, 1000), f.before ? Number(f.before) : null, f.reference || null];
  const scope = branchPredicate(user, 'stock', action, 'w.branch_id', params);
  return rows(pool,
    `SELECT l.id, l.at, l.txn_type, l.stock_status, l.quantity, l.unit_cost, l.value, l.batch_no, l.reference_type, l.reference_id, l.remarks, l.group_id,
            l.sales_order_id, l.sales_order_line_id, l.reverses_id, p.sku, p.name AS product_name, w.code AS warehouse_code, b.code AS bin_code,
            u.full_name AS actor, so.number AS sales_order_number
       FROM stock_ledger l JOIN products p ON p.id = l.product_id JOIN warehouses w ON w.id = l.warehouse_id
       LEFT JOIN bins b ON b.id = l.bin_id JOIN users u ON u.id = l.actor_id LEFT JOIN sales_orders so ON so.id = l.sales_order_id
      WHERE ($1::uuid IS NULL OR l.product_id = $1) AND ($2::uuid IS NULL OR l.warehouse_id = $2) AND ($3::text IS NULL OR l.txn_type = $3)
        AND ($4::uuid IS NULL OR l.sales_order_id = $4) AND ($5::date IS NULL OR l.at >= $5::date) AND ($6::date IS NULL OR l.at < $6::date + 1)
        AND ($8::bigint IS NULL OR l.id < $8) AND ($9::text IS NULL OR l.reference_type = $9) AND ${scope}
      ORDER BY l.id DESC LIMIT $7`, params);
}

export async function reorderAlerts(user: CurrentUser) {
  const params: unknown[] = [];
  const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
  return rows(pool,
    `SELECT p.id AS product_id, p.sku, p.name, p.unit_code, w.id AS warehouse_id, w.code AS warehouse_code, w.branch_id, l.min_qty, l.reorder_qty,
            greatest(coalesce(b.on_hand,0) - coalesce(r.reserved,0), 0) AS free,
            coalesce(i.inbound,0) AS inbound,
            greatest(l.reorder_qty, l.min_qty - greatest(coalesce(b.on_hand,0) - coalesce(r.reserved,0), 0) - coalesce(i.inbound,0)) AS suggested_qty,
            (greatest(coalesce(b.on_hand,0) - coalesce(r.reserved,0), 0) + coalesce(i.inbound,0)) < l.min_qty AS needs_order
       FROM reorder_levels l JOIN products p ON p.id = l.product_id JOIN warehouses w ON w.id = l.warehouse_id
       LEFT JOIN LATERAL (SELECT sum(quantity) AS on_hand FROM stock_balances WHERE product_id = l.product_id AND warehouse_id = l.warehouse_id AND stock_status = 'available') b ON true
       LEFT JOIN LATERAL (SELECT sum(quantity - issued_qty - released_qty) AS reserved FROM stock_reservations WHERE product_id = l.product_id AND warehouse_id = l.warehouse_id AND status = 'active') r ON true
       LEFT JOIN LATERAL (SELECT sum(greatest(pl.quantity - pl.cancelled_qty - pl.accepted_qty, 0)) AS inbound
                            FROM purchase_order_lines pl JOIN purchase_orders po ON po.id = pl.purchase_order_id
                           WHERE pl.product_id = l.product_id AND po.warehouse_id = l.warehouse_id AND po.status IN ('issued','partially_received')) i ON true
      WHERE greatest(coalesce(b.on_hand,0) - coalesce(r.reserved,0), 0) < l.min_qty AND ${scope} ORDER BY p.sku`, params);
}

/** Cost at which reserved stock was issued, so a return is valued the same way. */
async function issueCost(db: Db, reservationId: string) {
  const issued = await one(db,
    `SELECT coalesce(sum(-quantity),0) AS quantity, coalesce(sum(-value),0) AS value FROM stock_ledger WHERE reference_type = 'reservation' AND reference_id = $1 AND txn_type = 'issue'`, [reservationId]);
  return D(issued.quantity).gt(0) ? D(issued.value).div(issued.quantity).toDecimalPlaces(4).toString() : '0';
}

const attachment = (name: string, type: string, body: Buffer) => new StreamableFile(body, { type, disposition: `attachment; filename="${name}"` });

@Controller('inventory')
export class InventoryController {
  @Can('stock', 'view')
  @Get('lookups')
  async lookups(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
    return {
      warehouses: await rows(pool, `SELECT w.id, w.code, w.name, w.branch_id FROM warehouses w WHERE w.is_active AND ${scope} ORDER BY w.code`, params),
      bins: await rows(pool, `SELECT b.id, b.code, b.name, b.warehouse_id, b.is_active FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE ${scope} ORDER BY b.code`, params),
      products: await rows(pool, `SELECT id, sku, name, unit_code, item_type, make_or_buy, track_batches, barcode FROM products WHERE is_active ORDER BY sku`),
    };
  }

  @Can('stock', 'view')
  @Get('stock')
  stock(@User() user: CurrentUser, @Query() filters: Record<string, string>) {
    return stockPosition(user, filters);
  }

  @Can('stock', 'export')
  @Get('stock/export')
  async stockExport(@User() user: CurrentUser, @Query() filters: Record<string, string>, @Query('format') format = 'xlsx') {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const data = await stockPosition(user, filters, 'export');
    const report: TableReport = {
      title: 'Stock position and valuation',
      fields: [['Valuation', 'Moving weighted average cost of available stock; quarantined and rejected stock is not valued here']],
      columns: [
        { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item', weight: 2 }, { key: 'warehouse_code', label: 'Warehouse' },
        { key: 'on_hand', label: 'On hand', numeric: true }, { key: 'reserved', label: 'Reserved', numeric: true }, { key: 'free', label: 'Free', numeric: true },
        { key: 'quarantine', label: 'Quarantine', numeric: true }, { key: 'average_cost', label: 'Avg cost', numeric: true }, { key: 'value', label: 'Value (INR)', numeric: true },
      ],
      rows: data,
      totals: { value: data.reduce((sum, row) => sum.plus(row.value), D(0)).toFixed(2) },
    };
    await audit(pool, user, 'stock.export', 'stock', null, 'success', null, { rows: data.length, format });
    return format === 'pdf' ? attachment('stock.pdf', 'application/pdf', await tablePdf(report)) : attachment('stock.xlsx', XLSX_TYPE, await tableXlsx(report));
  }

  @Can('stock', 'view')
  @Get('stock/product/:productId')
  async product(@User() user: CurrentUser, @Param('productId', ParseUUIDPipe) productId: string) {
    const product = await one(pool, `SELECT id, sku, name, unit_code, item_type, make_or_buy, track_batches, barcode, standard_cost FROM products WHERE id = $1`, [productId]);
    if (!product) throw new NotFoundException('Product not found');
    const params: unknown[] = [productId];
    const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
    return {
      product,
      balances: await rows(pool,
        `SELECT s.id, s.stock_status, s.quantity, s.value, s.batch_no, s.first_in_at, w.code AS warehouse_code, w.name AS warehouse_name, b.code AS bin_code
           FROM stock_balances s JOIN warehouses w ON w.id = s.warehouse_id LEFT JOIN bins b ON b.id = s.bin_id
          WHERE s.product_id = $1 AND s.quantity > 0 AND ${scope} ORDER BY w.code, s.stock_status, s.first_in_at`, params),
      reservations: await rows(pool,
        `SELECT r.*, so.number AS sales_order_number, w.code AS warehouse_code FROM stock_reservations r JOIN warehouses w ON w.id = r.warehouse_id
           LEFT JOIN sales_orders so ON so.id = r.sales_order_id WHERE r.product_id = $1 AND r.status = 'active' AND ${scope} ORDER BY r.created_at`, params),
      position: await stockPosition(user, { productId }),
      ledger: await ledgerRows(user, { productId, limit: '50' }),
    };
  }

  @Can('stock', 'view')
  @Get('ledger')
  ledger(@User() user: CurrentUser, @Query() filters: Record<string, string>) {
    return ledgerRows(user, filters);
  }

  @Can('stock', 'export')
  @Get('ledger/export')
  async ledgerExport(@User() user: CurrentUser, @Query() filters: Record<string, string>, @Query('format') format = 'xlsx') {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const data = await ledgerRows(user, { ...filters, limit: '1000' }, 'export');
    const report: TableReport = {
      title: 'Stock ledger',
      columns: [
        { key: 'id', label: 'Entry' }, { key: 'at', label: 'Date' }, { key: 'txn_type', label: 'Type' }, { key: 'sku', label: 'SKU' },
        { key: 'warehouse_code', label: 'Warehouse' }, { key: 'stock_status', label: 'Status' }, { key: 'quantity', label: 'Quantity', numeric: true },
        { key: 'value', label: 'Value', numeric: true }, { key: 'sales_order_number', label: 'Sales order' },
      ],
      rows: data.map((row) => ({ ...row, at: new Date(row.at).toISOString().slice(0, 16).replace('T', ' ') })),
    };
    await audit(pool, user, 'stock.export', 'stock_ledger', null, 'success', null, { rows: data.length, format });
    return format === 'pdf' ? attachment('stock-ledger.pdf', 'application/pdf', await tablePdf(report)) : attachment('stock-ledger.xlsx', XLSX_TYPE, await tableXlsx(report));
  }

  @Can('stock', 'view')
  @Get('aging')
  aging(@User() user: CurrentUser, @Query('warehouseId') warehouseId?: string) {
    const params: unknown[] = [warehouseId || null];
    const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
    return rows(pool,
      `SELECT p.sku, p.name, w.code AS warehouse_code,
              coalesce(sum(s.quantity) FILTER (WHERE now() - s.first_in_at <= interval '30 days'), 0) AS d0_30,
              coalesce(sum(s.quantity) FILTER (WHERE now() - s.first_in_at > interval '30 days' AND now() - s.first_in_at <= interval '60 days'), 0) AS d31_60,
              coalesce(sum(s.quantity) FILTER (WHERE now() - s.first_in_at > interval '60 days' AND now() - s.first_in_at <= interval '90 days'), 0) AS d61_90,
              coalesce(sum(s.quantity) FILTER (WHERE now() - s.first_in_at > interval '90 days'), 0) AS d91_plus,
              sum(s.quantity) AS total, sum(s.value) AS value
         FROM stock_balances s JOIN products p ON p.id = s.product_id JOIN warehouses w ON w.id = s.warehouse_id
        WHERE s.stock_status = 'available' AND s.quantity > 0 AND ($1::uuid IS NULL OR w.id = $1) AND ${scope}
        GROUP BY p.sku, p.name, w.code ORDER BY p.sku, w.code`, params);
  }

  @Can('stock', 'view')
  @Get('bins')
  bins(@User() user: CurrentUser, @Query('warehouseId') warehouseId?: string) {
    const params: unknown[] = [warehouseId || null];
    const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
    return rows(pool, `SELECT b.*, w.code AS warehouse_code FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE ($1::uuid IS NULL OR w.id = $1) AND ${scope} ORDER BY w.code, b.code`, params);
  }

  @Can('stock', 'edit')
  @Post('bins')
  createBin(@User() user: CurrentUser, @Body() body: BinDto) {
    return tx(async (db) => {
      const warehouse = await warehouseOf(db, body.warehouseId);
      if (!mayBranch(user, 'stock', 'edit', warehouse.branch_id)) throw new ForbiddenException('You are not assigned to this warehouse\'s branch');
      const bin = await insert(db, 'bins', { warehouse_id: body.warehouseId, code: body.code, name: body.name });
      await audit(db, user, 'bins.create', 'bins', bin.id);
      return { id: bin.id };
    });
  }

  @Can('stock', 'edit')
  @Patch('bins/:id')
  updateBin(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: BinUpdateDto) {
    return tx(async (db) => {
      const bin = await one(db, `SELECT b.*, w.branch_id FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE b.id = $1 FOR UPDATE OF b`, [id]);
      if (!bin) throw new NotFoundException('Bin not found');
      if (!mayBranch(user, 'stock', 'edit', bin.branch_id)) throw new ForbiddenException('You are not assigned to this warehouse\'s branch');
      await db.query(`UPDATE bins SET name = coalesce($2, name), is_active = coalesce($3, is_active) WHERE id = $1`, [id, body.name ?? null, body.isActive ?? null]);
      await audit(db, user, 'bins.update', 'bins', id, 'success', null, body);
      return { ok: true };
    });
  }

  @Can('stock', 'view')
  @Get('reorder-levels')
  reorderLevels(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
    return rows(pool,
      `SELECT l.*, p.sku, p.name AS product_name, w.code AS warehouse_code FROM reorder_levels l JOIN products p ON p.id = l.product_id
         JOIN warehouses w ON w.id = l.warehouse_id WHERE ${scope} ORDER BY p.sku, w.code`, params);
  }

  @Can('stock', 'edit')
  @Put('reorder-levels')
  saveReorder(@User() user: CurrentUser, @Body() body: ReorderDto) {
    return tx(async (db) => {
      const warehouse = await warehouseOf(db, body.warehouseId);
      if (!mayBranch(user, 'stock', 'edit', warehouse.branch_id)) throw new ForbiddenException('You are not assigned to this warehouse\'s branch');
      const row = await one(db,
        `INSERT INTO reorder_levels (product_id, warehouse_id, min_qty, reorder_qty) VALUES ($1,$2,$3,$4)
         ON CONFLICT (product_id, warehouse_id) DO UPDATE SET min_qty = excluded.min_qty, reorder_qty = excluded.reorder_qty RETURNING id`,
        [body.productId, body.warehouseId, body.minQty, body.reorderQty]);
      await audit(db, user, 'reorder_levels.save', 'reorder_levels', row.id, 'success', null, body);
      await checkReorder(db, body.productId, body.warehouseId);
      return { id: row.id };
    });
  }

  @Can('stock', 'edit')
  @Delete('reorder-levels/:id')
  deleteReorder(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const level = await one(db, `SELECT l.*, w.branch_id FROM reorder_levels l JOIN warehouses w ON w.id = l.warehouse_id WHERE l.id = $1`, [id]);
      if (!level) throw new NotFoundException('Reorder level not found');
      if (!mayBranch(user, 'stock', 'edit', level.branch_id)) throw new ForbiddenException('You are not assigned to this warehouse\'s branch');
      await db.query(`DELETE FROM reorder_levels WHERE id = $1`, [id]);
      await audit(db, user, 'reorder_levels.delete', 'reorder_levels', id);
      return { ok: true };
    });
  }

  @Can('stock', 'view')
  @Get('reorder-alerts')
  alerts(@User() user: CurrentUser) {
    return reorderAlerts(user);
  }

  /** Issues reserved stock. More than the reservation, or more than is on hand, is refused. */
  @Can('stock', 'create')
  @Post('issues')
  issue(@User() user: CurrentUser, @Body() body: IssueDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'inventory.issue', async (db) => {
      const reservation = await one(db,
        `SELECT r.*, w.branch_id FROM stock_reservations r JOIN warehouses w ON w.id = r.warehouse_id WHERE r.id = $1`, [body.reservationId]);
      if (!reservation || !mayBranch(user, 'stock', 'view', reservation.branch_id)) throw new NotFoundException('Reservation not found');
      if (!mayBranch(user, 'stock', 'create', reservation.branch_id)) throw new ForbiddenException('You cannot issue stock in this branch');
      const result = await issueFromReservation(db, user, body.reservationId, body.quantity, body.remarks);
      if (reservation.sales_order_id) {
        await orderEvent(db, user, reservation.sales_order_id, 'Warehouse', 'Material issued', `${body.quantity} issued from reservation`, 'stock_reservation', reservation.id);
      }
      await audit(db, user, 'stock.issue', 'stock_reservations', reservation.id, 'success', body.remarks, { quantity: body.quantity, value: result.value });
      await checkReorder(db, reservation.product_id, reservation.warehouse_id);
      return { groupId: result.groupId, value: result.value };
    });
  }

  /** Leftover issued material goes back to stock at the cost it was issued at. */
  @Can('stock', 'create')
  @Post('returns')
  returnToStock(@User() user: CurrentUser, @Body() body: ReturnToStockDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'inventory.return', async (db) => {
      const reservation = await one(db,
        `SELECT r.*, w.branch_id FROM stock_reservations r JOIN warehouses w ON w.id = r.warehouse_id WHERE r.id = $1 FOR UPDATE OF r`, [body.reservationId]);
      if (!reservation || !mayBranch(user, 'stock', 'view', reservation.branch_id)) throw new NotFoundException('Reservation not found');
      if (!mayBranch(user, 'stock', 'create', reservation.branch_id)) throw new ForbiddenException('You cannot return stock in this branch');
      await binIn(db, body.binId, reservation.warehouse_id);
      const returned = D((await one(db, `SELECT coalesce(sum(quantity),0) AS quantity FROM reservation_events WHERE reservation_id = $1 AND event = 'returned'`, [reservation.id])).quantity);
      const open = D(reservation.issued_qty).minus(returned);
      if (D(body.quantity).gt(open)) throw new BadRequestException(`Only ${open.toFixed(3)} issued from this reservation can still be returned`);
      await lockStock(db, [[reservation.product_id, reservation.warehouse_id]]);
      const row = await postLedger(db, user, {
        txnType: 'return_to_stock', productId: reservation.product_id, warehouseId: reservation.warehouse_id, binId: body.binId, status: 'available',
        quantity: body.quantity, unitCost: await issueCost(db, reservation.id), referenceType: 'reservation', referenceId: reservation.id,
        salesOrderId: reservation.sales_order_id, salesOrderLineId: reservation.sales_order_line_id, remarks: body.remarks,
      });
      await insert(db, 'reservation_events', { reservation_id: reservation.id, event: 'returned', quantity: qty(body.quantity), actor_id: user.id, remarks: body.remarks, ledger_group_id: row.group_id });
      if (reservation.sales_order_id) await orderEvent(db, user, reservation.sales_order_id, 'Warehouse', 'Material returned to stock', `${body.quantity}: ${body.remarks}`, 'stock_reservation', reservation.id);
      await audit(db, user, 'stock.return', 'stock_reservations', reservation.id, 'success', body.remarks, { quantity: body.quantity });
      return { ledgerId: row.id };
    });
  }

  @Can('stock', 'create')
  @Post('transfers')
  transfer(@User() user: CurrentUser, @Body() body: TransferDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'inventory.transfer', async (db) => {
      const from = await warehouseOf(db, body.fromWarehouseId);
      const to = await warehouseOf(db, body.toWarehouseId);
      if (!from.is_active || !to.is_active) throw new BadRequestException('Both warehouses must be active');
      for (const warehouse of [from, to]) {
        if (!mayBranch(user, 'stock', 'create', warehouse.branch_id)) throw new ForbiddenException('A transfer needs access to the branches of both warehouses');
      }
      const transfer = await insert(db, 'stock_transfers', {
        number: await nextNumber(db, 'stock_transfer'), from_warehouse_id: from.id, to_warehouse_id: to.id, branch_id: from.branch_id,
        owner_id: user.id, remarks: body.remarks, created_by: user.id,
      });
      for (const line of body.lines) {
        await binIn(db, line.fromBinId, from.id);
        await binIn(db, line.toBinId, to.id);
        if (from.id === to.id && (line.fromBinId ?? null) === (line.toBinId ?? null)) throw new BadRequestException('Source and destination are the same');
        await lockStock(db, [[line.productId, from.id], [line.productId, to.id]]);
        const { free } = await availability(db, line.productId, from.id);
        if (free.lt(line.quantity)) throw new ConflictException(`Only ${free.toFixed(3)} is free to transfer; the rest is reserved for orders`);
        const groupId = randomUUID();
        for (const pick of await pickStock(db, line.productId, from.id, line.quantity, 'available', { batchNo: line.batchNo, binId: line.fromBinId })) {
          const out = await postLedger(db, user, {
            txnType: 'transfer_out', productId: line.productId, warehouseId: from.id, binId: pick.binId, batchNo: pick.batchNo, status: 'available',
            quantity: pick.quantity.negated().toString(), referenceType: 'transfer', referenceId: transfer.id, groupId,
          });
          await postLedger(db, user, {
            txnType: 'transfer_in', productId: line.productId, warehouseId: to.id, binId: line.toBinId, batchNo: pick.batchNo, status: 'available',
            quantity: pick.quantity.toString(), unitCost: out.unit_cost, referenceType: 'transfer', referenceId: transfer.id, groupId,
          });
        }
        await insert(db, 'stock_transfer_lines', {
          transfer_id: transfer.id, product_id: line.productId, from_bin_id: line.fromBinId, to_bin_id: line.toBinId, batch_no: line.batchNo ?? '', quantity: line.quantity,
        });
        await checkReorder(db, line.productId, from.id);
      }
      await docEvent(db, 'stock_transfer', transfer.id, user, 'Transferred', body.remarks);
      await audit(db, user, 'stock.transfer', 'stock_transfers', transfer.id, 'success', body.remarks, { from: from.code, to: to.code });
      return { id: transfer.id, number: transfer.number };
    });
  }

  @Can('stock', 'view')
  @Get('transfers')
  transfers(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = branchPredicate(user, 'stock', 'view', 't.branch_id', params);
    return rows(pool,
      `SELECT t.*, f.code AS from_code, d.code AS to_code, u.full_name AS created_name,
              (SELECT count(*)::int FROM stock_transfer_lines l WHERE l.transfer_id = t.id) AS lines
         FROM stock_transfers t JOIN warehouses f ON f.id = t.from_warehouse_id JOIN warehouses d ON d.id = t.to_warehouse_id JOIN users u ON u.id = t.created_by
        WHERE ${scope} ORDER BY t.created_at DESC LIMIT 200`, params);
  }

  /** Adjustments, wastage, opening balances and counts all need a second person's approval before stock moves. */
  @Can('stock', 'create')
  @Post('adjustments')
  createAdjustment(@User() user: CurrentUser, @Body() body: AdjustmentDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'inventory.adjustment', async (db) => {
      const warehouse = await warehouseOf(db, body.warehouseId);
      if (!mayBranch(user, 'stock', 'create', warehouse.branch_id)) throw new ForbiddenException('You cannot change stock in this branch');
      const lines: Record<string, unknown>[] = [];
      for (const [index, line] of body.lines.entries()) {
        const product = await one(db, `SELECT id, sku, track_batches, standard_cost FROM products WHERE id = $1 AND is_active`, [line.productId]);
        if (!product) throw new BadRequestException(`Line ${index + 1}: product is not available`);
        await binIn(db, line.binId, warehouse.id);
        const batchNo = line.batchNo ?? '';
        let delta: Decimal;
        let systemQty: string | null = null;
        let unitCost = line.unitCost ?? '0';
        if (body.kind === 'count') {
          if (line.countedQty === undefined) throw new BadRequestException(`Line ${index + 1}: enter the counted quantity`);
          const system = await one(db,
            `SELECT coalesce(sum(quantity),0) AS quantity FROM stock_balances WHERE product_id = $1 AND warehouse_id = $2 AND bin_id IS NOT DISTINCT FROM $3
               AND batch_no = $4 AND stock_status = 'available'`, [line.productId, warehouse.id, line.binId ?? null, batchNo]);
          systemQty = system.quantity;
          delta = D(line.countedQty).minus(system.quantity);
          if (delta.isZero()) continue;
        } else {
          if (line.quantity === undefined) throw new BadRequestException(`Line ${index + 1}: enter a quantity`);
          delta = D(line.quantity);
          if (body.kind === 'wastage' && delta.gt(0)) throw new BadRequestException(`Line ${index + 1}: wastage must be a negative quantity`);
          if (body.kind === 'opening' && delta.lt(0)) throw new BadRequestException(`Line ${index + 1}: an opening balance must be positive`);
          if (delta.gt(0) && (line.unitCost === undefined)) throw new BadRequestException(`Line ${index + 1}: enter the unit cost of the stock being added`);
          if (delta.gt(0) && product.track_batches && !batchNo) throw new BadRequestException(`Line ${index + 1}: ${product.sku} is batch tracked; enter a batch`);
          if (delta.lt(0)) unitCost = '0';
        }
        lines.push({
          line_no: lines.length + 1, product_id: product.id, bin_id: line.binId ?? null, batch_no: batchNo, system_qty: systemQty,
          counted_qty: line.countedQty ?? null, quantity_delta: qty(delta), unit_cost: unitCost,
        });
      }
      if (!lines.length) throw new BadRequestException('There is no variance to record');
      const adjustment = await insert(db, 'stock_adjustments', {
        number: await nextNumber(db, 'stock_adjustment'), kind: body.kind, warehouse_id: warehouse.id, branch_id: warehouse.branch_id,
        owner_id: user.id, reason: body.reason, created_by: user.id,
      });
      for (const line of lines) await insert(db, 'stock_adjustment_lines', { ...line, adjustment_id: adjustment.id });
      await docEvent(db, 'stock_adjustment', adjustment.id, user, 'Submitted for approval', body.reason);
      await audit(db, user, 'stock_adjustments.create', 'stock_adjustments', adjustment.id, 'success', body.reason, { kind: body.kind, lines: lines.length });
      await notifyWith(db, 'stock', 'approve', warehouse.branch_id, `${adjustment.number} (${body.kind}) is waiting for approval`, `/inventory/adjustments/${adjustment.id}`, [user.id]);
      return { id: adjustment.id, number: adjustment.number };
    });
  }

  @Can('stock', 'view')
  @Get('adjustments')
  adjustments(@User() user: CurrentUser, @Query('status') status?: string) {
    const params: unknown[] = [status || null];
    const scope = branchPredicate(user, 'stock', 'view', 'a.branch_id', params);
    return rows(pool,
      `SELECT a.*, w.code AS warehouse_code, u.full_name AS created_name, (SELECT count(*)::int FROM stock_adjustment_lines l WHERE l.adjustment_id = a.id) AS lines
         FROM stock_adjustments a JOIN warehouses w ON w.id = a.warehouse_id JOIN users u ON u.id = a.created_by
        WHERE ($1::text IS NULL OR a.status = $1) AND ${scope} ORDER BY a.created_at DESC LIMIT 300`, params);
  }

  @Can('stock', 'view')
  @Get('adjustments/:id')
  async adjustment(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const adjustment = await one(pool,
      `SELECT a.*, w.code AS warehouse_code, w.name AS warehouse_name, u.full_name AS created_name, d.full_name AS decided_name
         FROM stock_adjustments a JOIN warehouses w ON w.id = a.warehouse_id JOIN users u ON u.id = a.created_by LEFT JOIN users d ON d.id = a.decided_by WHERE a.id = $1`, [id]);
    if (!adjustment || !mayBranch(user, 'stock', 'view', adjustment.branch_id)) throw new NotFoundException('Adjustment not found');
    const mine = adjustment.created_by === user.id;
    const pending = adjustment.status === 'pending';
    const may = (action: string) => pending && mayBranch(user, 'stock', action, adjustment.branch_id);
    return {
      ...adjustment,
      lines: await rows(pool,
        `SELECT l.*, p.sku, p.name, b.code AS bin_code FROM stock_adjustment_lines l JOIN products p ON p.id = l.product_id LEFT JOIN bins b ON b.id = l.bin_id
          WHERE l.adjustment_id = $1 ORDER BY l.line_no`, [id]),
      events: await rows(pool, `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'stock_adjustment' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: {
        approve: { allowed: may('approve') && !mine, reason: !pending ? `Not available while ${adjustment.status}` : mine ? 'You cannot approve a stock change you requested' : !may('approve') ? 'You do not have permission' : undefined },
        reject: { allowed: may('reject') && !mine, reason: !pending ? `Not available while ${adjustment.status}` : mine ? 'You cannot decide a stock change you requested' : !may('reject') ? 'You do not have permission' : undefined },
        cancel: { allowed: pending && (mine || may('cancel')), reason: !pending ? `Not available while ${adjustment.status}` : undefined },
      },
    };
  }

  @Can('stock', 'approve')
  @Post('adjustments/:id/approve')
  async approveAdjustment(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionDto) {
    const outcome = await tx(async (db) => {
      const adjustment = await one(db, `SELECT * FROM stock_adjustments WHERE id = $1 FOR UPDATE`, [id]);
      if (!adjustment || !mayBranch(user, 'stock', 'view', adjustment.branch_id)) throw new NotFoundException('Adjustment not found');
      if (adjustment.version !== body.version) throw new ConflictException('This request changed. Reload and try again.');
      if (adjustment.status !== 'pending') throw new ConflictException(`This request is already ${adjustment.status}`);
      if (!mayBranch(user, 'stock', 'approve', adjustment.branch_id)) throw new ForbiddenException('You cannot approve stock changes in this branch');
      if (adjustment.created_by === user.id) return { denied: 'You cannot approve a stock change you requested' };
      const lines = await rows(db, `SELECT * FROM stock_adjustment_lines WHERE adjustment_id = $1 ORDER BY line_no`, [id]);
      const txn = { adjustment: 'adjustment', wastage: 'wastage', opening: 'opening', count: 'reconciliation' }[adjustment.kind as string]!;
      for (const line of lines) {
        await lockStock(db, [[line.product_id, adjustment.warehouse_id]]);
        const delta = D(line.quantity_delta);
        const common = {
          txnType: txn, productId: line.product_id, warehouseId: adjustment.warehouse_id, binId: line.bin_id, batchNo: line.batch_no, status: 'available' as const,
          referenceType: 'adjustment', referenceId: adjustment.id, referenceLineId: line.id, remarks: adjustment.reason,
        };
        if (adjustment.kind === 'count') {
          const now = await one(db,
            `SELECT coalesce(sum(quantity),0) AS quantity FROM stock_balances WHERE product_id = $1 AND warehouse_id = $2 AND bin_id IS NOT DISTINCT FROM $3
               AND batch_no = $4 AND stock_status = 'available'`, [line.product_id, adjustment.warehouse_id, line.bin_id, line.batch_no]);
          if (!D(now.quantity).eq(line.system_qty)) throw new ConflictException('Stock moved since this count was taken. Cancel it and count again.');
        }
        if (delta.gt(0)) {
          let cost = line.unit_cost;
          if (adjustment.kind === 'count') {
            const avg = await one(db,
              `SELECT CASE WHEN sum(quantity) > 0 THEN sum(value) / sum(quantity) END AS cost FROM stock_balances WHERE product_id = $1 AND warehouse_id = $2 AND stock_status = 'available'`,
              [line.product_id, adjustment.warehouse_id]);
            cost = avg.cost ?? (await one(db, `SELECT standard_cost FROM products WHERE id = $1`, [line.product_id])).standard_cost;
          }
          await postLedger(db, user, { ...common, quantity: delta.toString(), unitCost: String(cost) });
        } else {
          const { free } = await availability(db, line.product_id, adjustment.warehouse_id);
          if (free.lt(delta.abs())) throw new ConflictException('Part of this stock is reserved for orders. Release the reservation before reducing stock.');
          await postLedger(db, user, { ...common, quantity: delta.toString() });
        }
      }
      await db.query(`UPDATE stock_adjustments SET status = 'approved', decided_by = $2, decided_at = now(), decision_remarks = $3, version = version + 1 WHERE id = $1`,
        [id, user.id, body.remarks ?? null]);
      await docEvent(db, 'stock_adjustment', id, user, 'Approved and posted', body.remarks);
      await audit(db, user, 'stock_adjustments.approve', 'stock_adjustments', id, 'success', body.remarks, { kind: adjustment.kind });
      for (const line of lines) await checkReorder(db, line.product_id, adjustment.warehouse_id);
      return { denied: undefined };
    });
    if (outcome.denied) {
      await audit(pool, user, 'stock_adjustments.approve', 'stock_adjustments', id, 'denied', outcome.denied);
      throw new ForbiddenException(outcome.denied);
    }
    return { ok: true };
  }

  @Can('stock', 'reject')
  @Post('adjustments/:id/reject')
  async rejectAdjustment(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason for rejection');
    const outcome = await tx(async (db) => {
      const adjustment = await one(db, `SELECT * FROM stock_adjustments WHERE id = $1 FOR UPDATE`, [id]);
      if (!adjustment || !mayBranch(user, 'stock', 'view', adjustment.branch_id)) throw new NotFoundException('Adjustment not found');
      if (adjustment.version !== body.version) throw new ConflictException('This request changed. Reload and try again.');
      if (adjustment.status !== 'pending') throw new ConflictException(`This request is already ${adjustment.status}`);
      if (!mayBranch(user, 'stock', 'reject', adjustment.branch_id)) throw new ForbiddenException('You cannot reject stock changes in this branch');
      if (adjustment.created_by === user.id) return { denied: 'You cannot decide a stock change you requested' };
      await db.query(`UPDATE stock_adjustments SET status = 'rejected', decided_by = $2, decided_at = now(), decision_remarks = $3, version = version + 1 WHERE id = $1`, [id, user.id, body.remarks]);
      await docEvent(db, 'stock_adjustment', id, user, 'Rejected', body.remarks);
      await audit(db, user, 'stock_adjustments.reject', 'stock_adjustments', id, 'success', body.remarks);
      return { denied: undefined };
    });
    if (outcome.denied) {
      await audit(pool, user, 'stock_adjustments.reject', 'stock_adjustments', id, 'denied', outcome.denied);
      throw new ForbiddenException(outcome.denied);
    }
    return { ok: true };
  }

  @Can('stock', 'create')
  @Post('adjustments/:id/cancel')
  cancelAdjustment(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionDto) {
    return tx(async (db) => {
      const adjustment = await one(db, `SELECT * FROM stock_adjustments WHERE id = $1 FOR UPDATE`, [id]);
      if (!adjustment || !mayBranch(user, 'stock', 'view', adjustment.branch_id)) throw new NotFoundException('Adjustment not found');
      if (adjustment.status !== 'pending') throw new ConflictException(`This request is already ${adjustment.status}`);
      if (adjustment.created_by !== user.id && !mayBranch(user, 'stock', 'cancel', adjustment.branch_id)) throw new ForbiddenException('Only the requester or a manager can cancel it');
      await db.query(`UPDATE stock_adjustments SET status = 'cancelled', decided_by = NULL, decision_remarks = $2, version = version + 1 WHERE id = $1`, [id, body.remarks ?? null]);
      await docEvent(db, 'stock_adjustment', id, user, 'Cancelled', body.remarks);
      await audit(db, user, 'stock_adjustments.cancel', 'stock_adjustments', id, 'success', body.remarks);
      return { ok: true };
    });
  }

  /** PNG of a Code 128 barcode or a QR code for the given text. */
  @Can('stock', 'view')
  @Get('code')
  async code(@Query('type') type: string, @Query('text') text: string, @Res({ passthrough: true }) response: Response) {
    if (!['qr', 'code128'].includes(type)) throw new BadRequestException('type must be qr or code128');
    if (!text || text.length > 120 || !/^[\x20-\x7e]+$/.test(text)) throw new BadRequestException('text must be 1 to 120 printable ASCII characters');
    response.setHeader('Cache-Control', 'private, max-age=3600');
    return new StreamableFile(await codePng(type as 'qr' | 'code128', text), { type: 'image/png' });
  }

  /** Printable labels for products or bins. */
  @Can('stock', 'view')
  @Get('labels')
  async labels(@User() user: CurrentUser, @Query('kind') kind: string, @Query('ids') ids = '', @Query('warehouseId') warehouseId?: string) {
    if (!['products', 'bins'].includes(kind)) throw new BadRequestException('kind must be products or bins');
    const list = ids.split(',').filter(Boolean).slice(0, 60);
    if (list.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new BadRequestException('ids must be identifiers');
    let labels;
    if (kind === 'products') {
      const products = await rows(pool, `SELECT sku, name, barcode FROM products WHERE ($1::uuid[] IS NULL OR id = ANY($1)) AND is_active ORDER BY sku LIMIT 60`, [list.length ? list : null]);
      labels = products.map((p) => ({ title: p.sku, subtitle: p.name, barcode: p.barcode || p.sku, qr: `TZ:P:${p.sku}` }));
    } else {
      const params: unknown[] = [list.length ? list : null, warehouseId || null];
      const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
      const bins = await rows(pool,
        `SELECT b.code, b.name, w.code AS warehouse FROM bins b JOIN warehouses w ON w.id = b.warehouse_id
          WHERE ($1::uuid[] IS NULL OR b.id = ANY($1)) AND ($2::uuid IS NULL OR w.id = $2) AND b.is_active AND ${scope} ORDER BY w.code, b.code LIMIT 60`, params);
      labels = bins.map((b) => ({ title: `${b.warehouse} / ${b.code}`, subtitle: b.name ?? '', barcode: `${b.warehouse}-${b.code}`, qr: `TZ:B:${b.warehouse}:${b.code}` }));
    }
    return attachment(`${kind}-labels.pdf`, 'application/pdf', await labelsPdf(labels));
  }

  /** Resolves a scanned barcode or QR text to a product or bin, with stock where it is known. */
  @Can('stock', 'view')
  @Get('scan')
  async scan(@User() user: CurrentUser, @Query('code') code = '') {
    const text = code.trim();
    if (!text || text.length > 120) throw new BadRequestException('Scan or type a code');
    const productQr = /^TZ:P:(.+)$/.exec(text);
    const binQr = /^TZ:B:([^:]+):(.+)$/.exec(text);
    if (binQr) {
      const params: unknown[] = [binQr[1], binQr[2]];
      const scope = branchPredicate(user, 'stock', 'view', 'w.branch_id', params);
      const bin = await one(pool, `SELECT b.*, w.code AS warehouse_code FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE w.code = $1 AND b.code = $2 AND ${scope}`, params);
      if (!bin) throw new NotFoundException('No such bin');
      return {
        type: 'bin', bin,
        stock: await rows(pool, `SELECT p.sku, p.name, s.stock_status, s.batch_no, s.quantity FROM stock_balances s JOIN products p ON p.id = s.product_id WHERE s.bin_id = $1 AND s.quantity > 0 ORDER BY p.sku`, [bin.id]),
      };
    }
    const product = await one(pool, `SELECT id, sku, name, unit_code, barcode FROM products WHERE sku = $1 OR barcode = $1`, [productQr ? productQr[1] : text]);
    if (!product) throw new NotFoundException('No product or bin matches this code');
    return { type: 'product', product, position: await stockPosition(user, { productId: product.id }) };
  }
}
