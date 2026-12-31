/**
 * Availability check for approved sales orders: reserve finished stock, calculate material requirements from the
 * approved BOM, reserve usable material and show what is short. Work orders and production are Phase 3.
 */
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { IsOptional, IsUUID } from 'class-validator';
import Decimal from 'decimal.js';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, one, pool, rows, tx } from '../common/db';
import { releaseReservation, REQUIREMENT_SQL, refreshRequisition, remaining, reserveStock, shortageOf } from '../common/ledger';
import { Quantity, Text } from '../common/validation';
import { mayBranch, notifyWith, orderEvent } from '../common/workflow';
import { approvedBom } from './bom';
import { ledgerRows } from './inventory';

const D = (value: Decimal.Value) => new Decimal(value);

class CheckDto {
  @IsOptional() @IsUUID() warehouseId?: string;
}
class ReserveDto {
  @IsOptional() @Quantity() quantity?: string;
}
class ReleaseDto {
  @IsOptional() @Quantity() quantity?: string;
  @Text(500) remarks: string;
}

const roundUp = (value: Decimal) => value.toDecimalPlaces(3, Decimal.ROUND_UP);

async function chooseWarehouse(db: Db, order: any, requested?: string) {
  if (requested) {
    const warehouse = await one(db, `SELECT * FROM warehouses WHERE id = $1 AND is_active AND branch_id = $2`, [requested, order.branch_id]);
    if (!warehouse) throw new BadRequestException('Choose an active warehouse of the order\'s branch');
    return warehouse;
  }
  const previous = await one(db, `SELECT w.* FROM fulfilment_lines f JOIN warehouses w ON w.id = f.warehouse_id WHERE f.sales_order_id = $1 LIMIT 1`, [order.id]);
  if (previous) return previous;
  const options = await rows(db, `SELECT * FROM warehouses WHERE branch_id = $1 AND is_active ORDER BY code`, [order.branch_id]);
  if (options.length === 1) return options[0];
  throw new BadRequestException(options.length ? 'Choose the warehouse to check' : 'The order\'s branch has no active warehouse');
}

const requirementState = (db: Db, id: string) => one(db, `${REQUIREMENT_SQL} WHERE mr.id = $1`, [id]);

/** Reserves, calculates and records availability for every line of an approved order. Safe to repeat. */
async function runCheck(db: Db, user: CurrentUser, order: any, warehouse: any) {
  const lines = await rows(db,
    `SELECT l.*, p.sku, p.make_or_buy FROM sales_order_lines l JOIN products p ON p.id = l.product_id WHERE l.sales_order_id = $1 ORDER BY l.line_no`, [order.id]);
  const summary: string[] = [];
  let shortages = 0;
  for (const line of lines) {
    const direct = async () => D((await one(db,
      `SELECT coalesce(sum(quantity - released_qty),0) AS quantity FROM stock_reservations WHERE sales_order_line_id = $1 AND kind = 'finished' AND requirement_id IS NULL`, [line.id])).quantity);
    const need = D(line.quantity).minus(await direct());
    if (need.gt(0)) {
      await reserveStock(db, user, {
        productId: line.product_id, warehouseId: warehouse.id, kind: 'finished', quantity: need, salesOrderId: order.id, salesOrderLineId: line.id,
        remarks: 'Ready stock reserved by the availability check',
      });
    }
    const reserved = await direct();
    const uncovered = Decimal.max(0, D(line.quantity).minus(reserved));
    let status: string = 'covered';
    let bom: any;
    const needed: { productId: string; required: Decimal; bomId: string | null; bomVersion: number | null }[] = [];

    if (uncovered.gt(0)) {
      if (line.make_or_buy === 'buy') {
        needed.push({ productId: line.product_id, required: uncovered, bomId: null, bomVersion: null });
      } else {
        bom = await approvedBom(db, line.product_id);
        if (!bom) status = 'blocked_no_bom';
        else {
          for (const component of await rows(db, `SELECT * FROM bom_components WHERE bom_id = $1 ORDER BY line_no`, [bom.id])) {
            needed.push({
              productId: component.component_id, bomId: bom.id, bomVersion: bom.version,
              required: roundUp(uncovered.times(component.quantity_per).times(D(100).plus(component.waste_pct)).div(100)),
            });
          }
        }
      }
    }

    // Components no longer needed (line covered, or a new BOM version) drop to zero; their history stays.
    await db.query(`UPDATE material_requirements SET required_qty = 0, updated_at = now() WHERE sales_order_line_id = $1 AND NOT (product_id = ANY($2::uuid[]))`,
      [line.id, needed.map((n) => n.productId)]);
    for (const item of needed) {
      const requirement = await one(db,
        `INSERT INTO material_requirements (sales_order_id, sales_order_line_id, product_id, bom_id, bom_version, warehouse_id, required_qty)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (sales_order_line_id, product_id) DO UPDATE
           SET required_qty = excluded.required_qty, bom_id = excluded.bom_id, bom_version = excluded.bom_version, status = 'open', updated_at = now()
         RETURNING id`,
        [order.id, line.id, item.productId, item.bomId, item.bomVersion, warehouse.id, item.required.toFixed(3)]);
      const state = await requirementState(db, requirement.id);
      const gap = D(state.required_qty).minus(state.reserved_qty);
      if (gap.gt(0)) {
        await reserveStock(db, user, {
          productId: item.productId, warehouseId: warehouse.id, kind: item.bomId ? 'material' : 'finished', quantity: gap, salesOrderId: order.id,
          salesOrderLineId: line.id, requirementId: requirement.id, remarks: 'Usable stock reserved by the availability check',
        });
      }
      if (shortageOf(await requirementState(db, requirement.id)).gt(0)) {
        status = 'shortage';
        shortages += 1;
      }
    }
    if (uncovered.gt(0) && status === 'covered') status = 'materials_reserved';

    await db.query(
      `INSERT INTO fulfilment_lines (sales_order_id, sales_order_line_id, product_id, warehouse_id, status, ordered_qty, reserved_qty, uncovered_qty, bom_id, bom_version, checked_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (sales_order_line_id) DO UPDATE SET status = excluded.status, reserved_qty = excluded.reserved_qty, uncovered_qty = excluded.uncovered_qty,
         warehouse_id = excluded.warehouse_id, bom_id = excluded.bom_id, bom_version = excluded.bom_version, checked_by = excluded.checked_by,
         checked_at = now(), check_count = fulfilment_lines.check_count + 1`,
      [order.id, line.id, line.product_id, warehouse.id, status, line.quantity, reserved.toFixed(3), uncovered.toFixed(3), bom?.id ?? null, bom?.version ?? null, user.id]);
    summary.push(`line ${line.line_no} ${line.sku}: ${status.replace(/_/g, ' ')}${uncovered.gt(0) ? `, ${uncovered.toFixed(3)} still to make or buy` : ''}`);
  }
  return { summary, shortages, lines: await rows(db, `SELECT status FROM fulfilment_lines WHERE sales_order_id = $1`, [order.id]) };
}

/** Called when an order is cancelled: reservations are released, open requirements and requisition shares are cancelled. History stays. */
export async function releaseOrderAllocations(db: Db, user: CurrentUser, orderId: string) {
  for (const reservation of await rows(db, `SELECT * FROM stock_reservations WHERE sales_order_id = $1 AND status = 'active' FOR UPDATE`, [orderId])) {
    if (remaining(reservation).gt(0)) await releaseReservation(db, user, reservation.id, undefined, 'Order cancelled');
  }
  await db.query(`UPDATE material_requirements SET status = 'cancelled', updated_at = now() WHERE sales_order_id = $1`, [orderId]);
  await db.query(`UPDATE fulfilment_lines SET status = 'cancelled' WHERE sales_order_id = $1`, [orderId]);
  const touched = new Set<string>();
  for (const source of await rows(db,
    `SELECT s.id, s.requisition_line_id, s.quantity - s.fulfilled_qty - s.cancelled_qty AS open_qty FROM requisition_sources s
      WHERE s.sales_order_id = $1 AND s.quantity - s.fulfilled_qty - s.cancelled_qty > 0 FOR UPDATE`, [orderId])) {
    await db.query(`UPDATE requisition_sources SET cancelled_qty = cancelled_qty + $2 WHERE id = $1`, [source.id, source.open_qty]);
    const line = await one(db,
      `SELECT l.*, coalesce((SELECT sum(a.quantity - a.cancelled_qty) FROM po_line_allocations a WHERE a.requisition_line_id = l.id), 0) AS ordered
         FROM purchase_requisition_lines l WHERE l.id = $1 FOR UPDATE OF l`, [source.requisition_line_id]);
    // Quantity already on a purchase order stays; it arrives as free stock.
    const reduce = Decimal.min(D(source.open_qty), Decimal.max(0, D(line.quantity).minus(line.cancelled_qty).minus(line.ordered)));
    if (reduce.gt(0)) await db.query(`UPDATE purchase_requisition_lines SET cancelled_qty = cancelled_qty + $2 WHERE id = $1`, [line.id, reduce.toFixed(3)]);
    touched.add(line.requisition_id);
  }
  for (const requisitionId of touched) await refreshRequisition(db, requisitionId);
}

@Controller('fulfilment')
export class FulfilmentController {
  @Can('fulfilment', 'view')
  @Get('orders')
  list(@User() user: CurrentUser, @Query('q') q?: string) {
    const params: unknown[] = [q ? `%${q}%` : null];
    const scope = scopeFilter(user, 'fulfilment', 'view', 'o', params);
    return rows(pool,
      `SELECT o.id, o.number, o.due_date, o.fulfilment_status, o.branch_id, c.name AS customer_name, h.status AS handoff_status, h.created_at AS approved_handoff_at,
              (SELECT count(*)::int FROM sales_order_lines l WHERE l.sales_order_id = o.id) AS lines,
              (SELECT count(*)::int FROM fulfilment_lines f WHERE f.sales_order_id = o.id AND f.status = 'covered') AS covered,
              (SELECT count(*)::int FROM fulfilment_lines f WHERE f.sales_order_id = o.id AND f.status = 'shortage') AS short,
              (SELECT count(*)::int FROM fulfilment_lines f WHERE f.sales_order_id = o.id AND f.status = 'blocked_no_bom') AS blocked
         FROM sales_orders o JOIN customers c ON c.id = o.customer_id JOIN fulfilment_handoffs h ON h.sales_order_id = o.id
        WHERE o.status = 'approved' AND h.status <> 'cancelled' AND ($1::text IS NULL OR o.number ILIKE $1 OR c.name ILIKE $1) AND ${scope}
        ORDER BY (h.status = 'awaiting_availability_check') DESC, o.due_date, o.number`, params);
  }

  /** Open shortages: what must still be bought for approved orders. */
  @Can('fulfilment', 'view')
  @Get('shortages')
  shortages(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'fulfilment', 'view', 'o', params);
    return rows(pool,
      `SELECT * FROM (
         SELECT mr.id, mr.sales_order_id, o.number AS sales_order_number, o.due_date, o.branch_id, o.owner_id, mr.sales_order_line_id, sl.line_no,
                p.id AS product_id, p.sku, p.name, p.unit_code, mr.required_qty, mr.reserved_qty, mr.on_order_qty,
                greatest(mr.required_qty - mr.reserved_qty - mr.on_order_qty, 0) AS shortage
           FROM (${REQUIREMENT_SQL}) mr JOIN sales_orders o ON o.id = mr.sales_order_id JOIN sales_order_lines sl ON sl.id = mr.sales_order_line_id
           JOIN products p ON p.id = mr.product_id
          WHERE mr.status = 'open' AND o.status = 'approved' AND ${scope}) t
        WHERE shortage > 0 ORDER BY due_date, sales_order_number, line_no`, params);
  }

  @Can('fulfilment', 'view')
  @Get('orders/:id')
  async trace(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const order = await findScoped<any>(pool, user, 'sales_orders', 'fulfilment', 'view', id);
    const requirements = await rows(pool,
      `SELECT mr.*, p.sku, p.name, p.unit_code, sl.line_no,
              greatest(mr.required_qty - mr.reserved_qty - mr.on_order_qty, 0) AS shortage
         FROM (${REQUIREMENT_SQL}) mr JOIN products p ON p.id = mr.product_id JOIN sales_order_lines sl ON sl.id = mr.sales_order_line_id
        WHERE mr.sales_order_id = $1 ORDER BY sl.line_no, p.sku`, [id]);
    const canEdit = !!user.permissions['fulfilment:edit'] && mayBranch(user, 'fulfilment', 'edit', order.branch_id);
    const handoff = await one(pool, `SELECT id, status, created_at FROM fulfilment_handoffs WHERE sales_order_id = $1`, [id]);
    const live = order.status === 'approved' && handoff && handoff.status !== 'cancelled';
    return {
      order: {
        id: order.id, number: order.number, status: order.status, due_date: order.due_date, branch_id: order.branch_id, fulfilment_status: order.fulfilment_status,
        customer_name: (await one(pool, `SELECT name FROM customers WHERE id = $1`, [order.customer_id])).name,
      },
      handoff,
      lines: await rows(pool,
        `SELECT l.id, l.line_no, p.sku, p.name, p.make_or_buy, l.quantity, f.status, f.reserved_qty, f.uncovered_qty, f.bom_version, f.check_count, f.checked_at,
                w.code AS warehouse_code, u.full_name AS checked_name
           FROM sales_order_lines l JOIN products p ON p.id = l.product_id LEFT JOIN fulfilment_lines f ON f.sales_order_line_id = l.id
           LEFT JOIN warehouses w ON w.id = f.warehouse_id LEFT JOIN users u ON u.id = f.checked_by WHERE l.sales_order_id = $1 ORDER BY l.line_no`, [id]),
      requirements,
      reservations: await rows(pool,
        `SELECT r.*, p.sku, sl.line_no, w.code AS warehouse_code, r.quantity - r.issued_qty - r.released_qty AS remaining_qty,
                (SELECT json_agg(json_build_object('event', e.event, 'quantity', e.quantity, 'at', e.at, 'actor', u.full_name, 'remarks', e.remarks) ORDER BY e.id)
                   FROM reservation_events e JOIN users u ON u.id = e.actor_id WHERE e.reservation_id = r.id) AS events
           FROM stock_reservations r JOIN products p ON p.id = r.product_id JOIN warehouses w ON w.id = r.warehouse_id
           LEFT JOIN sales_order_lines sl ON sl.id = r.sales_order_line_id WHERE r.sales_order_id = $1 ORDER BY r.created_at`, [id]),
      requisitions: await rows(pool,
        `SELECT s.id, s.quantity, s.fulfilled_qty, s.cancelled_qty, s.requirement_id, r.id AS requisition_id, r.number, r.status, p.sku
           FROM requisition_sources s JOIN purchase_requisition_lines l ON l.id = s.requisition_line_id JOIN purchase_requisitions r ON r.id = l.requisition_id
           JOIN products p ON p.id = l.product_id WHERE s.sales_order_id = $1 ORDER BY r.number`, [id]),
      purchaseOrders: await rows(pool,
        `SELECT DISTINCT po.id, po.number, po.status, sup.name AS supplier_name, p.sku, pl.id AS po_line_id, pl.delivery_date,
                a.quantity - a.cancelled_qty AS allocated_qty, pl.quantity AS line_qty, pl.received_qty, pl.accepted_qty, pl.rejected_qty
           FROM requisition_sources s JOIN po_line_allocations a ON a.requisition_line_id = s.requisition_line_id
           JOIN purchase_order_lines pl ON pl.id = a.po_line_id JOIN purchase_orders po ON po.id = pl.purchase_order_id
           JOIN suppliers sup ON sup.id = po.supplier_id JOIN products p ON p.id = pl.product_id WHERE s.sales_order_id = $1 ORDER BY po.number`, [id]),
      ledger: user.permissions['stock:view'] ? await ledgerRows(user, { salesOrderId: id, limit: '200' }) : [],
      actions: {
        check: {
          allowed: !!live && canEdit,
          reason: !canEdit ? 'You do not have permission' : !live ? 'Only an approved order can be checked' : undefined,
        },
      },
    };
  }

  /** Reserves ready stock, calculates material requirements and shows the shortage. */
  @Can('fulfilment', 'edit')
  @Post('orders/:id/check')
  check(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CheckDto) {
    return tx(async (db) => {
      const order = await findScoped<any>(db, user, 'sales_orders', 'fulfilment', 'edit', id, true);
      const handoff = await one(db, `SELECT * FROM fulfilment_handoffs WHERE sales_order_id = $1 FOR UPDATE`, [id]);
      if (order.status !== 'approved' || !handoff || handoff.status === 'cancelled') throw new ConflictException('Only an approved order can be checked');
      const warehouse = await chooseWarehouse(db, order, body.warehouseId);
      const result = await runCheck(db, user, order, warehouse);
      const covered = result.lines.every((line) => line.status === 'covered');
      const fulfilment = covered ? 'stock_reserved'
        : result.lines.some((line) => line.status === 'blocked_no_bom') ? 'blocked_no_bom'
        : result.shortages ? 'material_shortage' : 'ready_for_production_planning';
      await db.query(`UPDATE sales_orders SET fulfilment_status = $2 WHERE id = $1`, [id, fulfilment]);
      await db.query(`UPDATE fulfilment_handoffs SET status = 'availability_checked' WHERE sales_order_id = $1`, [id]);
      await orderEvent(db, user, id, 'Warehouse', 'Availability checked', result.summary.join('; '), 'fulfilment_handoff', handoff.id);
      await audit(db, user, 'fulfilment.check', 'sales_orders', id, 'success', null, { warehouse: warehouse.code, result: result.summary });
      if (result.shortages) {
        await notifyWith(db, 'requisitions', 'create', order.branch_id, `${order.number}: material shortage needs a purchase requisition`, `/fulfilment/${id}`, [user.id]);
      }
      return { status: fulfilment, summary: result.summary };
    });
  }

  /** Reserves any free stock for a requirement that is not yet fully reserved. */
  @Can('fulfilment', 'edit')
  @Post('requirements/:id/reserve')
  reserve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReserveDto) {
    return tx(async (db) => {
      const requirement = await one(db, `SELECT * FROM material_requirements WHERE id = $1 FOR UPDATE`, [id]);
      if (!requirement) throw new NotFoundException('Requirement not found');
      const order = await findScoped<any>(db, user, 'sales_orders', 'fulfilment', 'edit', requirement.sales_order_id);
      if (order.status !== 'approved' || requirement.status !== 'open') throw new ConflictException('This requirement is no longer open');
      const state = await requirementState(db, id);
      const gap = D(state.required_qty).minus(state.reserved_qty);
      if (gap.lte(0)) throw new ConflictException('This requirement is already fully reserved');
      const wanted = body.quantity ? Decimal.min(D(body.quantity), gap) : gap;
      const bom = !!requirement.bom_id;
      const reservation = await reserveStock(db, user, {
        productId: requirement.product_id, warehouseId: requirement.warehouse_id, kind: bom ? 'material' : 'finished', quantity: wanted,
        salesOrderId: requirement.sales_order_id, salesOrderLineId: requirement.sales_order_line_id, requirementId: id, remarks: 'Reserved on request',
      });
      if (!reservation) throw new ConflictException('There is no free stock to reserve');
      await orderEvent(db, user, order.id, 'Warehouse', 'Material reserved', `${reservation.quantity} reserved`, 'material_requirement', id);
      await audit(db, user, 'fulfilment.reserve', 'material_requirements', id, 'success', null, { quantity: reservation.quantity });
      return { reserved: reservation.quantity };
    });
  }

  @Can('fulfilment', 'edit')
  @Post('reservations/:id/release')
  release(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReleaseDto) {
    return tx(async (db) => {
      const reservation = await one(db, `SELECT r.*, w.branch_id FROM stock_reservations r JOIN warehouses w ON w.id = r.warehouse_id WHERE r.id = $1`, [id]);
      if (!reservation) throw new NotFoundException('Reservation not found');
      if (!mayBranch(user, 'fulfilment', 'edit', reservation.branch_id)) throw new ForbiddenException('You cannot release reservations in this branch');
      const result = await releaseReservation(db, user, id, body.quantity, body.remarks);
      if (reservation.sales_order_id) {
        await orderEvent(db, user, reservation.sales_order_id, 'Warehouse', 'Reservation released', `${result.released.toFixed(3)}: ${body.remarks}`, 'stock_reservation', id);
      }
      await audit(db, user, 'fulfilment.release', 'stock_reservations', id, 'success', body.remarks, { quantity: result.released.toFixed(3) });
      return { ok: true };
    });
  }
}
