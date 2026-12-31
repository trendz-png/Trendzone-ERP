/** Phase 4: DSP-01..DSP-05 — Packing, cartons/labels, release gates, shipments, delivery/POD, sales returns & transport docs. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers,
  NotFoundException, Param, ParseUUIDPipe, Post, Query, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsDateString, IsIn, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { insert, one, pool, rows, tx, update } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { availability, lockStock, pickStock, postLedger, qty } from '../common/ledger';
import { nextNumber } from '../common/numbering';
import { detectFileType, getFile, putFile, safeFilename } from '../common/storage';
import { Money, Quantity, Text } from '../common/validation';
import { docEvent, mayBranch, notifyUsers, once, orderEvent } from '../common/workflow';

const D = (v: Decimal.Value) => new Decimal(v);

class PackLineDto {
  @IsUUID() salesOrderLineId: string;
  @Quantity() quantity: string;
  @IsOptional() @Text(60) batchNo?: string;
  @IsOptional() @IsUUID() binId?: string;
  @IsOptional() @IsUUID() qcReleaseId?: string;
}

class CreatePackingDto {
  @IsUUID() salesOrderId: string;
  @IsUUID() warehouseId: string;
  @IsOptional() @Text(500) notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => PackLineDto) lines: PackLineDto[];
}

class CreateShipmentDto {
  @IsUUID() packingListId: string;
  @IsOptional() @Text(120) transporter?: string;
  @IsOptional() @Text(60) vehicleNo?: string;
  @IsOptional() @Text(120) courierName?: string;
  @IsOptional() @Text(100) trackingNo?: string;
  @IsOptional() @Text(100) lrNo?: string;
  @IsOptional() @IsDateString() dispatchDate?: string;
  @IsOptional() @IsDateString() estimatedDelivery?: string;
  @IsOptional() @Money() freightCost?: string;
}

class DeliveryAttemptDto {
  @IsIn(['in_transit', 'delivered', 'failed', 'returned']) status: string;
  @IsOptional() @Text(150) recipientName?: string;
  @IsOptional() @Text(500) reason?: string;
  @IsOptional() @Text(1000) notes?: string;
}

class SalesReturnDto {
  @IsUUID() salesOrderId: string;
  @IsOptional() @IsUUID() shipmentId?: string;
  @IsUUID() salesOrderLineId: string;
  @IsUUID() warehouseId: string;
  @Quantity() quantity: string;
  @Text(500) reason: string;
}

class InspectReturnDto {
  @IsIn(['accepted_to_stock', 'rejected_scrap']) decision: string;
  @IsOptional() @Text(500) remarks?: string;
}

@Controller('dispatch')
export class DispatchController {
  @Can('packing', 'view')
  @Get('queue')
  queue(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'sales_orders', 'view', 'o', params);
    return rows(pool,
      `SELECT o.id, o.number, o.status, o.due_date, c.name AS customer_name,
              coalesce((SELECT sum(l.quantity) FROM sales_order_lines l WHERE l.sales_order_id = o.id), 0) AS ordered_qty,
              coalesce((SELECT sum(pl.packed_qty) FROM packing_lines pl JOIN packing_lists p ON p.id = pl.packing_list_id
                         WHERE p.sales_order_id = o.id AND p.status IN ('packed','dispatched')), 0) AS packed_qty,
              coalesce((SELECT sum(sl.quantity) FROM shipment_lines sl JOIN shipments s ON s.id = sl.shipment_id
                         WHERE s.sales_order_id = o.id AND s.status IN ('released','in_transit','delivered')), 0) AS shipped_qty
         FROM sales_orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'approved' AND (${scope} OR ${user.permissions['packing:view'] === 'all' ? 'TRUE' : 'FALSE'})
        ORDER BY o.due_date, o.number LIMIT 200`, params);
  }

  @Can('packing', 'view')
  @Get('packing-lists')
  packingLists(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'packing', 'view', 'pl', params);
    return rows(pool,
      `SELECT pl.*, o.number AS sales_order_number, w.code AS warehouse_code,
              coalesce((SELECT sum(l.packed_qty) FROM packing_lines l WHERE l.packing_list_id = pl.id), 0) AS total_qty
         FROM packing_lists pl JOIN sales_orders o ON o.id = pl.sales_order_id JOIN warehouses w ON w.id = pl.warehouse_id
        WHERE ${scope} ORDER BY pl.created_at DESC LIMIT 200`, params);
  }

  @Can('packing', 'view')
  @Get('packing-lists/:id')
  async packingDetail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const pl = await findScoped<any>(pool, user, 'packing_lists', 'packing', 'view', id);
    const lines = await rows(pool,
      `SELECT l.*, p.sku, p.name AS product_name, sl.line_no FROM packing_lines l
         JOIN products p ON p.id = l.product_id JOIN sales_order_lines sl ON sl.id = l.sales_order_line_id
        WHERE l.packing_list_id = $1`, [id]);
    const cartons = await rows(pool, `SELECT * FROM packing_cartons WHERE packing_list_id = $1 ORDER BY carton_no`, [id]);
    return { ...pl, lines, cartons };
  }

  /** DSP-01: Pack eligible available stock against approved sales order lines. */
  @Can('packing', 'create')
  @Post('packing-lists')
  pack(@User() user: CurrentUser, @Body() body: CreatePackingDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'packing:create', async (db) => {
      const order = await one(db, `SELECT * FROM sales_orders WHERE id = $1`, [body.salesOrderId]);
      if (!order || order.status !== 'approved') throw new ConflictException('Only approved sales orders can be packed');
      const wh = await one(db, `SELECT * FROM warehouses WHERE id = $1 AND is_active`, [body.warehouseId]);
      if (!wh) throw new BadRequestException('Warehouse not found');
      if (!mayBranch(user, 'packing', 'create', wh.branch_id)) throw new ForbiddenException('Outside branch scope');

      const number = await nextNumber(db, 'packing_list');
      const pl = await insert(db, 'packing_lists', {
        number, sales_order_id: order.id, warehouse_id: wh.id, branch_id: wh.branch_id,
        owner_id: user.id, packed_by: user.id, status: 'packed', notes: body.notes ?? null, created_by: user.id,
      });
      const carton = await insert(db, 'packing_cartons', {
        packing_list_id: pl.id, carton_no: 1, barcode: `${number}-C01`, status: 'packed',
      });

      for (const line of body.lines) {
        const soLine = await one(db, `SELECT * FROM sales_order_lines WHERE id = $1 AND sales_order_id = $2`, [line.salesOrderLineId, order.id]);
        if (!soLine) throw new BadRequestException('Order line does not belong to this sales order');
        const alreadyPacked = D((await one(db,
          `SELECT coalesce(sum(p.packed_qty),0) AS q FROM packing_lines p JOIN packing_lists l ON l.id = p.packing_list_id
            WHERE p.sales_order_line_id = $1 AND l.status IN ('packed','dispatched')`, [soLine.id])).q);
        const packQty = D(line.quantity);
        if (alreadyPacked.plus(packQty).gt(D(soLine.quantity))) {
          throw new BadRequestException(`Cannot pack ${packQty.toFixed(3)}: only ${D(soLine.quantity).minus(alreadyPacked).toFixed(3)} remains unpacked on line ${soLine.line_no}`);
        }
        await lockStock(db, [[soLine.product_id, wh.id]]);
        const avail = await availability(db, soLine.product_id, wh.id);
        const totalAlreadyPackedForProduct = D((await one(db,
          `SELECT coalesce(sum(p.packed_qty),0) AS q FROM packing_lines p JOIN packing_lists l ON l.id = p.packing_list_id
            WHERE p.product_id = $1 AND p.warehouse_id = $2 AND l.status = 'packed'`, [soLine.product_id, wh.id])).q);
        if (avail.onHand.minus(totalAlreadyPackedForProduct).lt(packQty)) {
          throw new ConflictException(`Insufficient approved available stock to pack ${packQty.toFixed(3)} (${avail.onHand.toFixed(3)} on hand, ${totalAlreadyPackedForProduct.toFixed(3)} already packed)`);
        }
        await insert(db, 'packing_lines', {
          packing_list_id: pl.id, carton_id: carton.id, sales_order_line_id: soLine.id,
          product_id: soLine.product_id, warehouse_id: wh.id, bin_id: line.binId ?? null,
          batch_no: line.batchNo ?? '', qc_release_id: line.qcReleaseId ?? null, packed_qty: qty(packQty),
        });
      }
      await docEvent(db, 'packing_list', pl.id, user, 'packed', `Packed against ${order.number}`);
      await orderEvent(db, user, order.id, 'Dispatch', 'Packed', `${number} ready for shipment release`, 'packing_list', pl.id);
      await audit(db, user, 'packing.create', 'packing_lists', pl.id, 'success', number);
      return pl;
    });
  }

  @Can('packing', 'cancel')
  @Post('packing-lists/:id/unpack')
  unpack(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const pl = await findScoped<any>(db, user, 'packing_lists', 'packing', 'cancel', id, true);
      if (pl.status !== 'packed') throw new ConflictException('Only undispatched packing lists can be unpacked');
      await db.query(`UPDATE packing_lists SET status = 'unpacked' WHERE id = $1`, [id]);
      await db.query(`UPDATE packing_cartons SET status = 'unpacked' WHERE packing_list_id = $1`, [id]);
      await docEvent(db, 'packing_list', id, user, 'unpacked', 'Returned to unpacked state');
      return { ok: true };
    });
  }

  @Can('shipments', 'view')
  @Get('shipments')
  shipments(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'shipments', 'view', 's', params);
    return rows(pool,
      `SELECT s.*, o.number AS sales_order_number, pl.number AS packing_number, c.name AS customer_name,
              coalesce((SELECT sum(sl.quantity) FROM shipment_lines sl WHERE sl.shipment_id = s.id), 0) AS total_qty
         FROM shipments s JOIN sales_orders o ON o.id = s.sales_order_id
         JOIN customers c ON c.id = o.customer_id
         LEFT JOIN packing_lists pl ON pl.id = s.packing_list_id
        WHERE ${scope} ORDER BY s.created_at DESC LIMIT 200`, params);
  }

  @Can('shipments', 'view')
  @Get('shipments/:id')
  async shipmentDetail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const s = await findScoped<any>(pool, user, 'shipments', 'shipments', 'view', id);
    const lines = await rows(pool,
      `SELECT l.*, p.sku, p.name AS product_name FROM shipment_lines l JOIN products p ON p.id = l.product_id WHERE l.shipment_id = $1`, [id]);
    const attempts = await rows(pool, `SELECT * FROM delivery_attempts WHERE shipment_id = $1 ORDER BY attempt_no DESC`, [id]);
    return { ...s, lines, attempts };
  }

  /** DSP-02 & DSP-03: Create and release a shipment, posting the outbound stock ledger entry exactly once. */
  @Can('shipments', 'create')
  @Post('shipments')
  createShipment(@User() user: CurrentUser, @Body() body: CreateShipmentDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'shipment:create', async (db) => {
      const pl = await one(db, `SELECT * FROM packing_lists WHERE id = $1 FOR UPDATE`, [body.packingListId]);
      if (!pl) throw new BadRequestException('Packing list not found');
      if (pl.status !== 'packed') throw new ConflictException('Packing list is already dispatched or unpacked');
      if (!mayBranch(user, 'shipments', 'create', pl.branch_id)) throw new ForbiddenException('Outside branch scope');
      const order = await one(db, `SELECT * FROM sales_orders WHERE id = $1`, [pl.sales_order_id]);
      if (order.status !== 'approved') throw new ConflictException('Order is not approved for dispatch');

      const packLines = await rows(db, `SELECT * FROM packing_lines WHERE packing_list_id = $1`, [pl.id]);
      if (!packLines.length) throw new BadRequestException('Packing list has no lines');

      const number = await nextNumber(db, 'shipment');
      const shipment = await insert(db, 'shipments', {
        number, sales_order_id: pl.sales_order_id, packing_list_id: pl.id, warehouse_id: pl.warehouse_id,
        branch_id: pl.branch_id, owner_id: user.id, transporter: body.transporter ?? null,
        vehicle_no: body.vehicleNo ?? null, courier_name: body.courierName ?? null, tracking_no: body.trackingNo ?? null,
        lr_no: body.lrNo ?? null, dispatch_date: body.dispatchDate ?? new Date().toISOString().slice(0, 10),
        estimated_delivery: body.estimatedDelivery ?? null, freight_cost: body.freightCost ?? '0',
        status: 'released', created_by: user.id, released_by: user.id, released_at: new Date(),
      });

      const groupId = randomUUID();
      for (const line of packLines) {
        await lockStock(db, [[line.product_id, line.warehouse_id]]);
        let lineValue = D(0);
        for (const pick of await pickStock(db, line.product_id, line.warehouse_id, line.packed_qty, 'available')) {
          const entry = await postLedger(db, user, {
            txnType: 'dispatch', productId: line.product_id, warehouseId: line.warehouse_id, binId: pick.binId,
            batchNo: pick.batchNo, status: 'available', quantity: pick.quantity.negated().toString(),
            referenceType: 'shipment', referenceId: shipment.id, salesOrderId: pl.sales_order_id,
            salesOrderLineId: line.sales_order_line_id, remarks: `Dispatched on ${number}`, groupId,
          });
          lineValue = lineValue.plus(D(entry.value).abs());
        }
        const unitCost = D(line.packed_qty).gt(0) ? lineValue.div(line.packed_qty).toDecimalPlaces(4) : D(0);
        await insert(db, 'shipment_lines', {
          shipment_id: shipment.id, packing_line_id: line.id, sales_order_line_id: line.sales_order_line_id,
          product_id: line.product_id, batch_no: line.batch_no, quantity: line.packed_qty, unit_cost: unitCost.toFixed(4), ledger_group_id: groupId,
        });
      }

      await db.query(`UPDATE shipments SET ledger_group_id = $2 WHERE id = $1`, [shipment.id, groupId]);
      await db.query(`UPDATE packing_lists SET status = 'dispatched' WHERE id = $1`, [pl.id]);
      await db.query(`UPDATE packing_cartons SET status = 'shipped' WHERE packing_list_id = $1`, [pl.id]);
      await docEvent(db, 'shipment', shipment.id, user, 'released', `Released with ${number}`);
      await orderEvent(db, user, pl.sales_order_id, 'Dispatch', 'Dispatched', `${number} released`, 'shipment', shipment.id);
      await audit(db, user, 'shipments.release', 'shipments', shipment.id, 'success', number);
      return shipment;
    });
  }

  /** DSP-04: Record delivery attempt (in_transit, delivered, failed, returned). Does NOT silently restock on failure. */
  @Can('shipments', 'edit')
  @Post('shipments/:id/attempts')
  recordAttempt(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DeliveryAttemptDto) {
    return tx(async (db) => {
      const s = await findScoped<any>(db, user, 'shipments', 'shipments', 'edit', id, true);
      if (['cancelled'].includes(s.status)) throw new ConflictException('Shipment is cancelled');
      const nextNo = (await one(db, `SELECT coalesce(max(attempt_no),0) + 1 AS n FROM delivery_attempts WHERE shipment_id = $1`, [id])).n;
      const attempt = await insert(db, 'delivery_attempts', {
        shipment_id: id, attempt_no: nextNo, status: body.status, recipient_name: body.recipientName ?? null,
        reason: body.reason ?? null, notes: body.notes ?? null, recorded_by: user.id,
      });
      const nextShipStatus = body.status === 'failed' ? 'failed_delivery' : body.status;
      await update(db, 'shipments', id, {
        status: nextShipStatus,
        ...(body.status === 'delivered' ? { delivered_at: new Date(), recipient_name: body.recipientName ?? null } : {}),
        version: s.version + 1,
      });
      await orderEvent(db, user, s.sales_order_id, 'Delivery', `Shipment ${nextShipStatus}`, `${s.number} attempt #${nextNo}`, 'shipment', id);
      await notifyUsers(db, [s.owner_id, s.created_by], `${s.number}: ${nextShipStatus.replace('_', ' ')}`, `/dispatch/shipments/${id}`);
      return attempt;
    });
  }

  /** DSP-04: Multipart proof-of-delivery upload stored privately. */
  @Can('shipments', 'edit')
  @Post('shipments/:id/pod')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async uploadPod(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Attach a proof-of-delivery file');
    const filename = safeFilename(file.originalname);
    const mime = detectFileType(filename, file.buffer);
    if (!mime) throw new BadRequestException('Only PDF, PNG and JPEG files are accepted');
    const s = await findScoped<any>(pool, user, 'shipments', 'shipments', 'edit', id);
    const key = `pod/${s.id}/${randomUUID()}-${filename}`;
    await putFile(key, file.buffer, mime);
    return tx(async (db) => {
      const latest = await one(db, `SELECT id FROM delivery_attempts WHERE shipment_id = $1 ORDER BY attempt_no DESC LIMIT 1`, [id]);
      if (latest) {
        await db.query(`UPDATE delivery_attempts SET pod_storage_key = $2, pod_filename = $3, pod_mime = $4 WHERE id = $1`, [latest.id, key, filename, mime]);
      } else {
        await insert(db, 'delivery_attempts', {
          shipment_id: id, attempt_no: 1, status: 'delivered', pod_storage_key: key, pod_filename: filename, pod_mime: mime, recorded_by: user.id,
        });
        await db.query(`UPDATE shipments SET status = 'delivered', delivered_at = now() WHERE id = $1`, [id]);
      }
      await audit(db, user, 'shipments.pod', 'shipments', id, 'success', filename);
      return { ok: true, filename, key };
    });
  }

  @Can('shipments', 'view')
  @Get('shipments/:id/pod/:attemptId')
  async downloadPod(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('attemptId', ParseUUIDPipe) attemptId: string) {
    await findScoped<any>(pool, user, 'shipments', 'shipments', 'view', id);
    const attempt = await one(pool, `SELECT * FROM delivery_attempts WHERE id = $1 AND shipment_id = $2`, [attemptId, id]);
    if (!attempt?.pod_storage_key) throw new NotFoundException('Proof of delivery not found');
    const body = await getFile(attempt.pod_storage_key);
    return new StreamableFile(body, { type: attempt.pod_mime, disposition: `attachment; filename="${attempt.pod_filename}"` });
  }

  /** DSP-04: Controlled customer returns routed to inspection before restocking. */
  @Can('sales_returns', 'view')
  @Get('returns')
  returns(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'sales_returns', 'view', 'r', params);
    return rows(pool,
      `SELECT r.*, o.number AS sales_order_number, p.sku, p.name AS product_name
         FROM sales_returns r JOIN sales_orders o ON o.id = r.sales_order_id JOIN products p ON p.id = r.product_id
        WHERE ${scope} ORDER BY r.created_at DESC LIMIT 200`, params);
  }

  @Can('sales_returns', 'create')
  @Post('returns')
  createReturn(@User() user: CurrentUser, @Body() body: SalesReturnDto) {
    return tx(async (db) => {
      const order = await one(db, `SELECT * FROM sales_orders WHERE id = $1`, [body.salesOrderId]);
      const line = await one(db, `SELECT * FROM sales_order_lines WHERE id = $1 AND sales_order_id = $2`, [body.salesOrderLineId, body.salesOrderId]);
      if (!order || !line) throw new BadRequestException('Sales order or line not found');
      const wh = await one(db, `SELECT * FROM warehouses WHERE id = $1`, [body.warehouseId]);
      if (!wh) throw new BadRequestException('Warehouse not found');
      const ret = await insert(db, 'sales_returns', {
        number: await nextNumber(db, 'sales_return'), sales_order_id: order.id, shipment_id: body.shipmentId ?? null,
        sales_order_line_id: line.id, product_id: line.product_id, warehouse_id: wh.id, branch_id: wh.branch_id,
        owner_id: user.id, quantity: body.quantity, reason: body.reason, created_by: user.id,
      });
      return ret;
    });
  }

  @Can('sales_returns', 'approve')
  @Post('returns/:id/inspect')
  inspectReturn(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: InspectReturnDto) {
    return tx(async (db) => {
      const ret = await findScoped<any>(db, user, 'sales_returns', 'sales_returns', 'approve', id, true);
      if (ret.status !== 'pending_inspection') throw new ConflictException('Return already inspected');
      if (body.decision === 'accepted_to_stock') {
        const prod = await one(db, `SELECT standard_cost FROM products WHERE id = $1`, [ret.product_id]);
        await lockStock(db, [[ret.product_id, ret.warehouse_id]]);
        await postLedger(db, user, {
          txnType: 'sales_return', productId: ret.product_id, warehouseId: ret.warehouse_id, status: 'available',
          quantity: ret.quantity, unitCost: prod.standard_cost ?? '0', referenceType: 'sales_return', referenceId: id,
          salesOrderId: ret.sales_order_id, salesOrderLineId: ret.sales_order_line_id, remarks: body.remarks ?? 'Returned to stock after inspection',
        });
      }
      return update(db, 'sales_returns', id, {
        status: body.decision, inspected_by: user.id, inspected_at: new Date(), remarks: body.remarks ?? null,
      });
    });
  }

  /** DSP-05: Printable Packing List / Delivery Challan / E-way bill info PDF & Excel. */
  @Can('shipments', 'export')
  @Get('shipments/:id/export')
  async exportShipment(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('doc') doc = 'delivery_challan', @Query('format') format = 'pdf') {
    const s = await this.shipmentDetail(user, id);
    const report: TableReport = {
      title: doc === 'packing_list' ? 'Packing List' : doc === 'eway_bill_info' ? 'E-Way Bill Information' : 'Delivery Challan',
      number: s.number,
      fields: [
        ['Status', s.status], ['Transporter', s.transporter ?? '—'], ['Vehicle #', s.vehicle_no ?? '—'],
        ['LR / Tracking', s.tracking_no ?? s.lr_no ?? '—'], ['Dispatch date', String(s.dispatch_date ?? '').slice(0, 10)],
      ],
      columns: [
        { key: 'sku', label: 'SKU' }, { key: 'product_name', label: 'Item', weight: 2 },
        { key: 'batch_no', label: 'Batch' }, { key: 'quantity', label: 'Qty', numeric: true },
      ],
      rows: s.lines,
    };
    const isXlsx = format === 'xlsx';
    const body = isXlsx ? await tableXlsx(report) : await tablePdf(report);
    return new StreamableFile(body, { type: isXlsx ? XLSX_TYPE : 'application/pdf', disposition: `attachment; filename="${s.number}-${doc}.${isXlsx ? 'xlsx' : 'pdf'}"` });
  }
}
