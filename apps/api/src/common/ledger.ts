/**
 * The stock engine: ledger postings, availability, reservations and allocation of received goods.
 * Every quantity is derived from stock_ledger; stock_balances is maintained by a database trigger.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import { CurrentUser } from './access';
import { Db, insert, one, rows } from './db';
import { notifyWith } from './workflow';

export type StockStatus = 'available' | 'quarantine' | 'rejected';

export interface LedgerEntry {
  txnType: string;
  productId: string;
  warehouseId: string;
  binId?: string | null;
  batchNo?: string;
  status: StockStatus;
  /** Signed. */
  quantity: string;
  /** Required for increases; decreases are costed at the balance's average cost by the database. */
  unitCost?: string;
  referenceType: string;
  referenceId?: string | null;
  referenceLineId?: string | null;
  salesOrderId?: string | null;
  salesOrderLineId?: string | null;
  remarks?: string | null;
  groupId?: string;
  reversesId?: number;
}

const D = (value: Decimal.Value) => new Decimal(value);
export const qty = (value: Decimal.Value) => D(value).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);

/** Serialises stock changes per product and warehouse. Locks are always taken in sorted order. */
export async function lockStock(db: Db, pairs: [string, string][]) {
  const keys = [...new Set(pairs.map(([product, warehouse]) => `stock:${product}:${warehouse}`))].sort();
  for (const key of keys) await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [key]);
}

export async function postLedger(db: Db, user: CurrentUser, entry: LedgerEntry) {
  const amount = D(entry.quantity);
  if (amount.isZero()) throw new BadRequestException('Quantity must not be zero');
  const key = [entry.productId, entry.warehouseId, entry.binId ?? null, entry.batchNo ?? '', entry.status];
  if (amount.isNegative()) {
    const balance = await one(db,
      `SELECT quantity FROM stock_balances
        WHERE product_id = $1 AND warehouse_id = $2 AND bin_id IS NOT DISTINCT FROM $3 AND batch_no = $4 AND stock_status = $5 FOR UPDATE`, key);
    if (!balance || D(balance.quantity).lt(amount.abs())) {
      throw new BadRequestException(`Not enough ${entry.status} stock in that location and batch (${balance?.quantity ?? '0.000'} on hand)`);
    }
  }
  return insert(db, 'stock_ledger', {
    txn_type: entry.txnType, product_id: entry.productId, warehouse_id: entry.warehouseId, bin_id: entry.binId ?? null,
    batch_no: entry.batchNo ?? '', stock_status: entry.status, quantity: qty(amount), unit_cost: entry.unitCost ?? '0',
    group_id: entry.groupId ?? randomUUID(), reference_type: entry.referenceType, reference_id: entry.referenceId ?? null,
    reference_line_id: entry.referenceLineId ?? null, sales_order_id: entry.salesOrderId ?? null,
    sales_order_line_id: entry.salesOrderLineId ?? null, reverses_id: entry.reversesId ?? null, actor_id: user.id, remarks: entry.remarks ?? null,
  });
}

export interface Availability { onHand: Decimal; quarantine: Decimal; rejected: Decimal; reserved: Decimal; free: Decimal }

export async function availability(db: Db, productId: string, warehouseId: string): Promise<Availability> {
  const status = await rows(db,
    `SELECT stock_status, coalesce(sum(quantity),0) AS quantity FROM stock_balances WHERE product_id = $1 AND warehouse_id = $2 GROUP BY stock_status`,
    [productId, warehouseId]);
  const of = (name: string) => D(status.find((row) => row.stock_status === name)?.quantity ?? 0);
  const reserved = D((await one(db,
    `SELECT coalesce(sum(quantity - issued_qty - released_qty),0) AS reserved FROM stock_reservations
      WHERE product_id = $1 AND warehouse_id = $2 AND status = 'active'`, [productId, warehouseId])).reserved);
  const onHand = of('available');
  return { onHand, quarantine: of('quarantine'), rejected: of('rejected'), reserved, free: Decimal.max(0, onHand.minus(reserved)) };
}

/** Oldest stock first. Locks the balances it takes from. */
export async function pickStock(db: Db, productId: string, warehouseId: string, quantity: Decimal.Value, status: StockStatus,
  where: { batchNo?: string; binId?: string } = {}) {
  const balances = await rows(db,
    `SELECT id, bin_id, batch_no, quantity FROM stock_balances
      WHERE product_id = $1 AND warehouse_id = $2 AND stock_status = $3 AND quantity > 0
        AND ($4::text IS NULL OR batch_no = $4) AND ($5::uuid IS NULL OR bin_id = $5)
      ORDER BY first_in_at, id FOR UPDATE`,
    [productId, warehouseId, status, where.batchNo ?? null, where.binId ?? null]);
  let left = D(quantity);
  const picks: { binId: string | null; batchNo: string; quantity: Decimal }[] = [];
  for (const balance of balances) {
    if (left.lte(0)) break;
    const take = Decimal.min(left, balance.quantity);
    picks.push({ binId: balance.bin_id, batchNo: balance.batch_no, quantity: take });
    left = left.minus(take);
  }
  if (left.gt(0)) throw new BadRequestException(`Not enough ${status} stock: ${D(quantity).minus(left).toFixed(3)} found, ${D(quantity).toFixed(3)} needed`);
  return picks;
}

interface ReserveRequest {
  productId: string;
  warehouseId: string;
  kind: 'finished' | 'material';
  quantity: Decimal.Value;
  /** Fail instead of reserving less than asked. */
  exact?: boolean;
  salesOrderId?: string | null;
  salesOrderLineId?: string | null;
  requirementId?: string | null;
  poLineId?: string | null;
  grnLineId?: string | null;
  remarks?: string;
}

/** Reserves up to the free quantity. Returns what was reserved, or undefined when nothing was free. */
export async function reserveStock(db: Db, user: CurrentUser, request: ReserveRequest) {
  await lockStock(db, [[request.productId, request.warehouseId]]);
  const { free } = await availability(db, request.productId, request.warehouseId);
  const wanted = D(request.quantity);
  if (request.exact && free.lt(wanted)) throw new ConflictException(`Only ${free.toFixed(3)} is free to reserve`);
  const reserved = Decimal.min(wanted, free);
  if (reserved.lte(0)) return undefined;
  const row = await insert(db, 'stock_reservations', {
    product_id: request.productId, warehouse_id: request.warehouseId, kind: request.kind, quantity: qty(reserved),
    sales_order_id: request.salesOrderId ?? null, sales_order_line_id: request.salesOrderLineId ?? null,
    requirement_id: request.requirementId ?? null, po_line_id: request.poLineId ?? null, grn_line_id: request.grnLineId ?? null, created_by: user.id,
  });
  await insert(db, 'reservation_events', { reservation_id: row.id, event: 'reserved', quantity: qty(reserved), actor_id: user.id, remarks: request.remarks ?? null });
  return row;
}

export const remaining = (reservation: any) => D(reservation.quantity).minus(reservation.issued_qty).minus(reservation.released_qty);

export async function releaseReservation(db: Db, user: CurrentUser, reservationId: string, quantity?: string, remarks?: string) {
  const reservation = await one(db, `SELECT * FROM stock_reservations WHERE id = $1 FOR UPDATE`, [reservationId]);
  if (!reservation) throw new BadRequestException('Reservation not found');
  const left = remaining(reservation);
  const amount = quantity ? D(quantity) : left;
  if (amount.lte(0) || amount.gt(left)) throw new BadRequestException(`Only ${left.toFixed(3)} is still reserved`);
  await db.query(`UPDATE stock_reservations SET released_qty = released_qty + $2, status = CASE WHEN $3::numeric = 0 THEN 'closed' ELSE status END WHERE id = $1`,
    [reservationId, qty(amount), qty(left.minus(amount))]);
  await insert(db, 'reservation_events', { reservation_id: reservationId, event: 'released', quantity: qty(amount), actor_id: user.id, remarks: remarks ?? null });
  return { reservation, released: amount };
}

/** Issues reserved stock oldest-first. Cannot issue more than is reserved or on hand. */
export async function issueFromReservation(db: Db, user: CurrentUser, reservationId: string, quantity: string, remarks?: string) {
  const reservation = await one(db, `SELECT * FROM stock_reservations WHERE id = $1 FOR UPDATE`, [reservationId]);
  if (!reservation) throw new BadRequestException('Reservation not found');
  if (reservation.status !== 'active') throw new ConflictException('This reservation is closed');
  const left = remaining(reservation);
  const amount = D(quantity);
  if (amount.gt(left)) throw new BadRequestException(`Only ${left.toFixed(3)} is reserved; reserve more material before issuing ${amount.toFixed(3)}`);
  await lockStock(db, [[reservation.product_id, reservation.warehouse_id]]);
  const groupId = randomUUID();
  let value = D(0);
  for (const pick of await pickStock(db, reservation.product_id, reservation.warehouse_id, amount, 'available')) {
    const row = await postLedger(db, user, {
      txnType: 'issue', productId: reservation.product_id, warehouseId: reservation.warehouse_id, binId: pick.binId, batchNo: pick.batchNo,
      status: 'available', quantity: pick.quantity.negated().toString(), referenceType: 'reservation', referenceId: reservation.id,
      salesOrderId: reservation.sales_order_id, salesOrderLineId: reservation.sales_order_line_id, remarks, groupId,
    });
    value = value.plus(D(row.value).abs());
  }
  await db.query(`UPDATE stock_reservations SET issued_qty = issued_qty + $2, status = CASE WHEN $3::numeric = 0 THEN 'closed' ELSE status END WHERE id = $1`,
    [reservationId, qty(amount), qty(left.minus(amount))]);
  await insert(db, 'reservation_events', {
    reservation_id: reservationId, event: 'issued', quantity: qty(amount), actor_id: user.id, remarks: remarks ?? null, ledger_group_id: groupId,
  });
  return { groupId, reservation, value: value.toFixed(2) };
}

/** Quantity still to be bought for a requirement: required less reserved and less what is already on order. */
export const REQUIREMENT_SQL = `
  SELECT mr.*,
    coalesce((SELECT sum(r.quantity - r.released_qty) FROM stock_reservations r WHERE r.requirement_id = mr.id), 0) AS reserved_qty,
    coalesce((SELECT sum(r.issued_qty) FROM stock_reservations r WHERE r.requirement_id = mr.id), 0) AS issued_qty,
    coalesce((SELECT sum(s.quantity - s.fulfilled_qty - s.cancelled_qty) FROM requisition_sources s WHERE s.requirement_id = mr.id), 0) AS on_order_qty
  FROM material_requirements mr`;

export const shortageOf = (requirement: { required_qty: string; reserved_qty: string; on_order_qty: string }) =>
  Decimal.max(0, D(requirement.required_qty).minus(requirement.reserved_qty).minus(requirement.on_order_qty));

/**
 * Accepted goods first cover the outstanding requirements the purchase was raised for, oldest first.
 * Anything left over stays as free stock (shared purchases and replenishment).
 */
export async function allocateAccepted(db: Db, user: CurrentUser, poLineId: string, grnLineId: string, warehouseId: string, productId: string, accepted: Decimal.Value) {
  let left = D(accepted);
  const reservations: any[] = [];
  const allocations = await rows(db,
    `SELECT * FROM po_line_allocations WHERE po_line_id = $1 AND quantity - cancelled_qty - reserved_qty > 0 ORDER BY id FOR UPDATE`, [poLineId]);
  for (const allocation of allocations) {
    let room = Decimal.min(left, D(allocation.quantity).minus(allocation.cancelled_qty).minus(allocation.reserved_qty));
    const sources = await rows(db,
      `SELECT s.*, mr.bom_id, mr.status AS requirement_status FROM requisition_sources s
         JOIN material_requirements mr ON mr.id = s.requirement_id
         JOIN sales_orders o ON o.id = s.sales_order_id
        WHERE s.requisition_line_id = $1 AND s.quantity - s.fulfilled_qty - s.cancelled_qty > 0
          AND mr.status = 'open' AND o.status <> 'cancelled'
        ORDER BY s.created_at, s.id FOR UPDATE OF s`, [allocation.requisition_line_id]);
    for (const source of sources) {
      if (room.lte(0)) break;
      const reservation = await reserveStock(db, user, {
        productId, warehouseId, kind: source.bom_id ? 'material' : 'finished',
        quantity: Decimal.min(room, D(source.quantity).minus(source.fulfilled_qty).minus(source.cancelled_qty)),
        salesOrderId: source.sales_order_id, salesOrderLineId: source.sales_order_line_id, requirementId: source.requirement_id,
        poLineId, grnLineId, remarks: 'Accepted goods allocated to the order they were bought for',
      });
      if (!reservation) continue;
      reservations.push(reservation);
      const given = D(reservation.quantity);
      await db.query(`UPDATE requisition_sources SET fulfilled_qty = fulfilled_qty + $2 WHERE id = $1`, [source.id, qty(given)]);
      await db.query(`UPDATE po_line_allocations SET reserved_qty = reserved_qty + $2 WHERE id = $1`, [allocation.id, qty(given)]);
      room = room.minus(given);
      left = left.minus(given);
    }
  }
  return { allocated: D(accepted).minus(left), reservations };
}

/** Status of a requisition follows what has been ordered, cancelled and accepted against its lines. */
export async function refreshRequisition(db: Db, requisitionId: string) {
  const lines = await rows(db,
    `SELECT l.id, l.quantity - l.cancelled_qty AS open_qty,
            coalesce((SELECT sum(a.quantity - a.cancelled_qty) FROM po_line_allocations a WHERE a.requisition_line_id = l.id), 0) AS ordered_qty,
            coalesce((SELECT sum(least(a.quantity - a.cancelled_qty, p.accepted_qty)) FROM po_line_allocations a
                        JOIN purchase_order_lines p ON p.id = a.po_line_id WHERE a.requisition_line_id = l.id), 0) AS accepted_qty
       FROM purchase_requisition_lines l WHERE l.requisition_id = $1`, [requisitionId]);
  const live = lines.filter((line) => D(line.open_qty).gt(0));
  let status = 'open';
  if (!live.length) status = 'cancelled';
  else if (live.every((line) => D(line.ordered_qty).gte(line.open_qty))) {
    status = live.every((line) => D(line.accepted_qty).gte(line.open_qty)) ? 'closed' : 'ordered';
  }
  await db.query(`UPDATE purchase_requisitions SET status = $2 WHERE id = $1`, [requisitionId, status]);
}

/** Warns purchasing and warehouse staff when free stock falls below the reorder level. */
export async function checkReorder(db: Db, productId: string, warehouseId: string) {
  const level = await one(db, `SELECT l.min_qty, p.sku, w.name AS warehouse, w.branch_id FROM reorder_levels l
                                JOIN products p ON p.id = l.product_id JOIN warehouses w ON w.id = l.warehouse_id
                               WHERE l.product_id = $1 AND l.warehouse_id = $2`, [productId, warehouseId]);
  if (!level) return;
  const { free } = await availability(db, productId, warehouseId);
  if (free.gte(level.min_qty)) return;
  const title = `Reorder: ${level.sku} is below its minimum at ${level.warehouse}`;
  const open = await one(db, `SELECT 1 FROM notifications WHERE title = $1 AND read_at IS NULL LIMIT 1`, [title]);
  if (open) return;
  await notifyWith(db, 'requisitions', 'create', level.branch_id, title, '/inventory/reorder');
}
