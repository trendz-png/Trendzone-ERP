/** Phase 3: QC-01..QC-04 — Checklists, Final QC, Defects/Photos, Rework & Reinspection, Scrap, and Finished Goods Release. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get,
  NotFoundException, Param, ParseUUIDPipe, Post, Query, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsObject, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { insert, one, pool, rows, tx } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { lockStock, postLedger, qty } from '../common/ledger';
import { nextNumber } from '../common/numbering';
import { detectFileType, getFile, putFile, safeFilename } from '../common/storage';
import { NonNegativeQuantity, Quantity, Text } from '../common/validation';
import { docEvent, mayBranch, notifyUsers, orderEvent } from '../common/workflow';

const D = (v: Decimal.Value) => new Decimal(v);

class ChecklistItemDto {
  @Text(120) parameterName: string;
  @IsOptional() @Text(300) specification?: string;
  @IsOptional() @IsBoolean() isMandatory?: boolean;
}

class CreateChecklistDto {
  @IsOptional() @IsUUID() productId?: string;
  @Text(150) name: string;
  @IsOptional() @Text(100) category?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ChecklistItemDto) items: ChecklistItemDto[];
}

class FinalInspectionDto {
  @IsOptional() @IsUUID() checklistId?: string;
  @IsOptional() @IsUUID() reworkOfId?: string;
  @Quantity() inspectedQty: string;
  @NonNegativeQuantity() acceptedQty: string;
  @IsOptional() @NonNegativeQuantity() reworkQty?: string;
  @IsOptional() @NonNegativeQuantity() rejectedQty?: string;
  @IsOptional() @NonNegativeQuantity() scrapQty?: string;
  @IsOptional() @IsArray() checklistResults?: Record<string, unknown>[];
  @IsOptional() @IsObject() measurements?: Record<string, string | number>;
  @IsOptional() @IsArray() photos?: string[];
  @IsOptional() @Text(500) defectSummary?: string;
  @IsOptional() @Text(1000) remarks?: string;
}

class ReleaseDto {
  @IsUUID() inspectionId: string;
  @Quantity() releasedQty: string;
  @IsOptional() @Text(500) remarks?: string;
}

@Controller('qc-checklists')
export class QcChecklistsController {
  @Can('qc_checklists', 'view')
  @Get()
  list(@Query('productId') productId?: string) {
    return rows(pool,
      `SELECT c.*, p.sku, p.name AS product_name,
              (SELECT count(*)::int FROM qc_checklist_items i WHERE i.checklist_id = c.id) AS item_count
         FROM qc_checklists c LEFT JOIN products p ON p.id = c.product_id
        WHERE ($1::uuid IS NULL OR c.product_id = $1) ORDER BY c.created_at DESC`, [productId || null]);
  }

  @Can('qc_checklists', 'view')
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const c = await one(pool, `SELECT * FROM qc_checklists WHERE id = $1`, [id]);
    if (!c) throw new NotFoundException('Checklist not found');
    const items = await rows(pool, `SELECT * FROM qc_checklist_items WHERE checklist_id = $1 ORDER BY sequence_no`, [id]);
    return { ...c, items };
  }

  @Can('qc_checklists', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CreateChecklistDto) {
    return tx(async (db) => {
      const c = await insert(db, 'qc_checklists', {
        product_id: body.productId ?? null, name: body.name.trim(), category: body.category ?? null, created_by: user.id,
      });
      for (const [i, item] of body.items.entries()) {
        await insert(db, 'qc_checklist_items', {
          checklist_id: c.id, sequence_no: i + 1, parameter_name: item.parameterName.trim(),
          specification: item.specification ?? null, is_mandatory: item.isMandatory ?? true,
        });
      }
      await audit(db, user, 'qc_checklists.create', 'qc_checklists', c.id, 'success', c.name);
      return c;
    });
  }
}

@Controller('final-qc')
export class FinalQcController {
  @Can('final_qc', 'view')
  @Get('queue')
  queue(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'work_orders', 'view', 'wo', params);
    return rows(pool,
      `SELECT wo.*, p.sku, p.name AS product_name, so.number AS sales_order_number
         FROM work_orders wo JOIN products p ON p.id = wo.product_id LEFT JOIN sales_orders so ON so.id = wo.sales_order_id
        WHERE wo.status IN ('qc_pending','rework','passed') AND ${scope} ORDER BY wo.created_at DESC`, params);
  }

  @Can('final_qc', 'view')
  @Get('inspections')
  inspections() {
    return rows(pool,
      `SELECT fi.*, wo.number AS work_order_number, p.sku, u.full_name AS inspector_name
         FROM final_inspections fi
         JOIN work_orders wo ON wo.id = fi.work_order_id
         JOIN products p ON p.id = wo.product_id
         JOIN users u ON u.id = fi.inspector_id
        ORDER BY fi.inspected_at DESC LIMIT 200`);
  }

  @Can('final_qc', 'view')
  @Get('rework')
  rework() {
    return rows(pool,
      `SELECT r.*, wo.number AS work_order_number, p.sku, fi.number AS inspection_number
         FROM rework_orders r
         JOIN work_orders wo ON wo.id = r.work_order_id
         JOIN products p ON p.id = wo.product_id
         JOIN final_inspections fi ON fi.id = r.inspection_id
        ORDER BY r.created_at DESC LIMIT 200`);
  }

  @Can('qc_releases', 'view')
  @Get('releases')
  releases() {
    return rows(pool,
      `SELECT qr.*, wo.number AS work_order_number, p.sku, p.name AS product_name, w.code AS warehouse_code,
              u.full_name AS approved_name, so.number AS sales_order_number
         FROM qc_releases qr
         JOIN work_orders wo ON wo.id = qr.work_order_id
         JOIN products p ON p.id = qr.product_id
         JOIN warehouses w ON w.id = qr.warehouse_id
         JOIN users u ON u.id = qr.approved_by
         LEFT JOIN sales_orders so ON so.id = qr.sales_order_id
        ORDER BY qr.approved_at DESC LIMIT 200`);
  }

  /** Records an immutable Final QC inspection. Automatically routes rework units to rework_orders. */
  @Can('final_qc', 'create')
  @Post('work-orders/:id/inspect')
  inspect(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: FinalInspectionDto) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'view', id, true);
      if (!['qc_pending', 'in_progress', 'rework', 'passed'].includes(wo.status)) {
        throw new ConflictException('Work order is not ready for final quality inspection');
      }
      const inspected = D(body.inspectedQty);
      const accepted = D(body.acceptedQty);
      const rework = D(body.reworkQty ?? 0);
      const rejected = D(body.rejectedQty ?? 0);
      const scrap = D(body.scrapQty ?? 0);
      if (!accepted.plus(rework).plus(rejected).plus(scrap).equals(inspected)) {
        throw new BadRequestException('Accepted + rework + rejected + scrap must equal inspected quantity');
      }
      const outcome = rework.gt(0) && accepted.lte(0) ? 'rework' : rejected.gt(0) || scrap.gt(0) ? (accepted.gt(0) ? 'passed' : 'rejected') : 'passed';

      const number = await nextNumber(db, 'final_inspection');
      const inspection = await insert(db, 'final_inspections', {
        number, work_order_id: id, checklist_id: body.checklistId ?? null, batch_no: wo.batch_no,
        rework_of_id: body.reworkOfId ?? null, inspector_id: user.id, inspected_qty: qty(inspected),
        accepted_qty: qty(accepted), rework_qty: qty(rework), rejected_qty: qty(rejected), scrap_qty: qty(scrap),
        outcome, checklist_results: JSON.stringify(body.checklistResults ?? []),
        measurements: JSON.stringify(body.measurements ?? {}), photos: JSON.stringify(body.photos ?? []),
        defect_summary: body.defectSummary ?? null, remarks: body.remarks ?? null,
      });

      let reworkOrder = null;
      if (rework.gt(0)) {
        const rwkNo = await nextNumber(db, 'rework_order');
        reworkOrder = await insert(db, 'rework_orders', {
          number: rwkNo, work_order_id: id, inspection_id: inspection.id, quantity: qty(rework),
          reason: body.defectSummary ?? body.remarks ?? 'Rework required by Final QC', created_by: user.id,
        });
      }

      if (body.reworkOfId) {
        await db.query(`UPDATE rework_orders SET status = 'closed', completed_at = now(), reinspection_id = $2 WHERE inspection_id = $1 AND status <> 'closed'`,
          [body.reworkOfId, inspection.id]);
      }

      const nextStatus = accepted.gt(0) ? 'passed' : rework.gt(0) ? 'rework' : 'rejected';
      await db.query(
        `UPDATE work_orders
            SET accepted_qty = accepted_qty + $2, rework_qty = rework_qty + $3,
                rejected_qty = rejected_qty + $4, scrap_qty = scrap_qty + $5,
                status = $6, version = version + 1
          WHERE id = $1`,
        [id, qty(accepted), qty(rework), qty(rejected), qty(scrap), nextStatus],
      );

      await docEvent(db, 'work_order', id, user, `qc_${outcome}`, `${number}: accepted ${qty(accepted)}, rework ${qty(rework)}, rejected ${qty(rejected)}, scrap ${qty(scrap)}`);
      if (wo.sales_order_id) {
        await orderEvent(db, user, wo.sales_order_id, 'Quality Control', `Final QC ${outcome}`,
          `${wo.number}: accepted ${qty(accepted)}, rework ${qty(rework)}, rejected ${qty(rejected)}`, 'final_inspection', inspection.id);
      }
      await audit(db, user, 'final_qc.inspect', 'final_inspections', inspection.id, 'success', outcome, { accepted: qty(accepted), rework: qty(rework) });
      await notifyUsers(db, [wo.owner_id, wo.created_by], `${wo.number} Final QC: ${outcome} (${qty(accepted)} accepted)`, `/production/work-orders/${id}`);
      return { inspection, reworkOrder };
    });
  }

  @Can('production', 'edit')
  @Post('rework/:id/complete')
  completeRework(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const r = await one(db, `SELECT * FROM rework_orders WHERE id = $1 FOR UPDATE`, [id]);
      if (!r) throw new NotFoundException('Rework order not found');
      if (r.status === 'closed') throw new ConflictException('Rework is already closed');
      await db.query(`UPDATE rework_orders SET status = 'qc_pending' WHERE id = $1`, [id]);
      await db.query(`UPDATE work_orders SET status = 'qc_pending' WHERE id = $1`, [r.work_order_id]);
      await docEvent(db, 'work_order', r.work_order_id, user, 'qc_pending', `${r.number} rework completed; mandatory reinspection required`);
      return { ok: true };
    });
  }

  /** QC-04: Releases ONLY accepted units from passed inspections into Finished Goods stock. */
  @Can('qc_releases', 'approve')
  @Post('releases')
  release(@User() user: CurrentUser, @Body() body: ReleaseDto) {
    return tx(async (db) => {
      const insp = await one(db, `SELECT * FROM final_inspections WHERE id = $1`, [body.inspectionId]);
      if (!insp) throw new NotFoundException('Inspection not found');
      const wo = await one(db, `SELECT * FROM work_orders WHERE id = $1 FOR UPDATE`, [insp.work_order_id]);
      if (!wo) throw new NotFoundException('Work order not found');
      if (!mayBranch(user, 'qc_releases', 'approve', wo.branch_id)) throw new ForbiddenException('Outside branch scope');
      if (D(insp.accepted_qty).lte(0)) throw new ConflictException('Only passed/accepted units can be released to finished goods');

      const alreadyReleased = D((await one(db, `SELECT coalesce(sum(released_qty),0) AS r FROM qc_releases WHERE inspection_id = $1`, [insp.id])).r);
      const releaseQty = D(body.releasedQty);
      if (alreadyReleased.plus(releaseQty).gt(D(insp.accepted_qty))) {
        throw new BadRequestException(`Only ${D(insp.accepted_qty).minus(alreadyReleased).toFixed(3)} accepted units remain unreleased on ${insp.number}`);
      }

      const unitCost = D(wo.target_qty).gt(0)
        ? D(wo.material_cost_total).plus(wo.labour_cost_total).plus(wo.overhead_cost_total).div(wo.target_qty).toDecimalPlaces(4)
        : D(0);

      await lockStock(db, [[wo.product_id, wo.warehouse_id]]);
      const groupId = randomUUID();
      await postLedger(db, user, {
        txnType: 'fg_receipt', productId: wo.product_id, warehouseId: wo.warehouse_id, batchNo: wo.batch_no,
        status: 'available', quantity: qty(releaseQty), unitCost: unitCost.toFixed(4),
        referenceType: 'qc_release', referenceId: wo.id, salesOrderId: wo.sales_order_id,
        salesOrderLineId: wo.sales_order_line_id, remarks: body.remarks ?? `Released from ${wo.number} (${insp.number})`, groupId,
      });

      const relNo = await nextNumber(db, 'qc_release');
      const release = await insert(db, 'qc_releases', {
        number: relNo, work_order_id: wo.id, inspection_id: insp.id, product_id: wo.product_id, warehouse_id: wo.warehouse_id,
        batch_no: wo.batch_no, released_qty: qty(releaseQty), unit_cost: unitCost.toFixed(4),
        sales_order_id: wo.sales_order_id, sales_order_line_id: wo.sales_order_line_id,
        ledger_group_id: groupId, approved_by: user.id, remarks: body.remarks ?? null,
      });

      const newReleased = D(wo.released_qty).plus(releaseQty);
      const nextStatus = newReleased.gte(D(wo.target_qty)) ? 'completed' : wo.status;
      await db.query(`UPDATE work_orders SET released_qty = $2, status = $3, version = version + 1 WHERE id = $1`, [wo.id, qty(newReleased), nextStatus]);

      await docEvent(db, 'work_order', wo.id, user, 'released_to_fg', `${relNo}: released ${qty(releaseQty)} units to finished goods`);
      if (wo.sales_order_id) {
        await orderEvent(db, user, wo.sales_order_id, 'Quality Control', 'Ready to dispatch',
          `${relNo}: ${qty(releaseQty)} finished goods released`, 'qc_release', release.id);
      }
      await audit(db, user, 'qc_releases.approve', 'qc_releases', release.id, 'success', relNo, { qty: qty(releaseQty) });
      return release;
    });
  }

  @Can('qc_releases', 'export')
  @Get('releases/:id/export')
  async exportRelease(@Param('id', ParseUUIDPipe) id: string, @Query('format') format = 'pdf') {
    const r = await one(pool,
      `SELECT qr.*, wo.number AS wo_number, fi.number AS fi_number, p.sku, p.name AS product_name, w.code AS warehouse_code, u.full_name AS approved_name
         FROM qc_releases qr JOIN work_orders wo ON wo.id = qr.work_order_id JOIN final_inspections fi ON fi.id = qr.inspection_id
         JOIN products p ON p.id = qr.product_id JOIN warehouses w ON w.id = qr.warehouse_id JOIN users u ON u.id = qr.approved_by
        WHERE qr.id = $1`, [id]);
    if (!r) throw new NotFoundException('QC release not found');
    const report: TableReport = {
      title: 'QC Release Approval',
      number: r.number,
      fields: [
        ['Work order', r.wo_number], ['Inspection', r.fi_number], ['Product', `${r.sku} — ${r.product_name}`],
        ['Warehouse', r.warehouse_code], ['Batch', r.batch_no], ['Approved by', r.approved_name],
      ],
      columns: [
        { key: 'sku', label: 'SKU' }, { key: 'released_qty', label: 'Released qty', numeric: true }, { key: 'unit_cost', label: 'Unit cost', numeric: true },
      ],
      rows: [r],
    };
    const isXlsx = format === 'xlsx';
    const body = isXlsx ? await tableXlsx(report) : await tablePdf(report);
    return new StreamableFile(body, { type: isXlsx ? XLSX_TYPE : 'application/pdf', disposition: `attachment; filename="${r.number}.${isXlsx ? 'xlsx' : 'pdf'}"` });
  }

  /** Private multipart photo upload linked to an immutable final inspection. */
  @Can('final_qc', 'create')
  @Post('inspections/:id/photos')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async uploadPhoto(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Attach an image or PDF file');
    const insp = await one(pool, `SELECT fi.id, wo.branch_id FROM final_inspections fi JOIN work_orders wo ON wo.id = fi.work_order_id WHERE fi.id = $1`, [id]);
    if (!insp) throw new NotFoundException('Inspection not found');
    if (!mayBranch(user, 'final_qc', 'create', insp.branch_id)) throw new ForbiddenException('Outside branch scope');
    const filename = safeFilename(file.originalname);
    const mime = detectFileType(filename, file.buffer);
    if (!mime) throw new BadRequestException('Only PNG, JPEG and PDF files are accepted');
    const storageKey = `qc/${id}/${randomUUID()}-${filename}`;
    await putFile(storageKey, file.buffer, mime);
    return insert(pool, 'qc_inspection_files', {
      inspection_id: id, storage_key: storageKey, filename, mime_type: mime, size_bytes: file.buffer.length, uploaded_by: user.id,
    });
  }

  @Can('final_qc', 'view')
  @Get('files/:fileId')
  async downloadPhoto(@User() user: CurrentUser, @Param('fileId', ParseUUIDPipe) fileId: string) {
    const f = await one(pool,
      `SELECT qf.*, wo.branch_id FROM qc_inspection_files qf
         JOIN final_inspections fi ON fi.id = qf.inspection_id JOIN work_orders wo ON wo.id = fi.work_order_id WHERE qf.id = $1`, [fileId]);
    if (!f) throw new NotFoundException('File not found');
    if (!mayBranch(user, 'final_qc', 'view', f.branch_id)) throw new ForbiddenException('Outside branch scope');
    const body = await getFile(f.storage_key);
    return new StreamableFile(body, { type: f.mime_type, disposition: `attachment; filename="${f.filename}"` });
  }
}
