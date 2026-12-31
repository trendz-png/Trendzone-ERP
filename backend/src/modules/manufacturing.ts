/** Phase 3: PRO-01..PRO-04 — Production planning, capacity, work orders, material issue/return/wastage, stages, Kanban & calendar. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile,
} from '@nestjs/common';
import { IsDateString, IsIn, IsInt, IsOptional, IsUUID, Min } from 'class-validator';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { availability, lockStock, pickStock, postLedger, qty, reserveStock } from '../common/ledger';
import { nextNumber } from '../common/numbering';
import { Money, NonNegativeQuantity, Quantity, Text } from '../common/validation';
import { branchPredicate, docEvent, mayBranch, notifyUsers, notifyWith, once, orderEvent } from '../common/workflow';

const D = (v: Decimal.Value) => new Decimal(v);

const DEFAULT_STAGES = [
  { sequence_no: 1, stage_code: 'cutting', stage_name: 'Cutting', department: 'Cutting' },
  { sequence_no: 2, stage_code: 'stitching', stage_name: 'Stitching', department: 'Stitching' },
  { sequence_no: 3, stage_code: 'filling', stage_name: 'Filling & Assembly', department: 'Assembly' },
  { sequence_no: 4, stage_code: 'finishing', stage_name: 'Finishing & Packing Prep', department: 'Finishing' },
];

class CreateMachineDto {
  @Text(40) code: string;
  @Text(150) name: string;
  @Text(80) department: string;
  @IsUUID() branchId: string;
  @NonNegativeQuantity() dailyCapacityUnits: string;
  @IsInt() @Min(1) dailyCapacityMinutes: number;
  @IsOptional() @Text(500) notes?: string;
}

class UpdateMachineDto {
  @IsOptional() @IsIn(['operational', 'maintenance', 'down', 'retired']) status?: string;
  @IsOptional() @NonNegativeQuantity() dailyCapacityUnits?: string;
  @IsOptional() @IsInt() @Min(1) dailyCapacityMinutes?: number;
  @IsOptional() @IsDateString() lastMaintenanceDate?: string;
  @IsOptional() @IsDateString() nextMaintenanceDate?: string;
  @IsOptional() @Text(500) notes?: string;
}

class DowntimeDto {
  @IsOptional() @IsUUID() workOrderId?: string;
  @IsIn(['maintenance', 'breakdown', 'changeover', 'power', 'material_wait', 'other']) kind: string;
  @IsDateString() startedAt: string;
  @IsOptional() @IsDateString() endedAt?: string;
  @IsInt() @Min(0) downtimeMinutes: number;
  @IsOptional() @Text(500) remarks?: string;
}

class CreateWorkOrderDto {
  @IsIn(['sales_order', 'replenishment']) source: 'sales_order' | 'replenishment';
  @IsOptional() @IsUUID() salesOrderId?: string;
  @IsOptional() @IsUUID() salesOrderLineId?: string;
  @IsUUID() productId: string;
  @IsUUID() warehouseId: string;
  @Quantity() targetQty: string;
  @IsOptional() @Text(60) batchNo?: string;
  @IsOptional() @IsIn(['low', 'normal', 'high', 'urgent']) priority?: string;
  @IsOptional() @IsDateString() plannedStart?: string;
  @IsOptional() @IsDateString() plannedEnd?: string;
  @IsOptional() @Text(1000) notes?: string;
}

class VersionRemarksDto {
  @IsInt() @Min(1) version: number;
  @IsOptional() @Text(1000) remarks?: string;
}

class MaterialTxnDto {
  @IsUUID() componentId: string;
  @Quantity() quantity: string;
  @IsOptional() @Text(500) remarks?: string;
}

class UpdateStageDto {
  @IsOptional() @IsUUID() assignedTo?: string;
  @IsOptional() @IsUUID() machineId?: string;
  @IsOptional() @IsIn(['pending', 'in_progress', 'paused', 'completed']) status?: string;
  @IsOptional() @NonNegativeQuantity() outputQty?: string;
  @IsOptional() @NonNegativeQuantity() rejectedQty?: string;
  @IsOptional() @IsInt() @Min(0) elapsedMinutes?: number;
  @IsOptional() @Money() labourCost?: string;
  @IsOptional() @Money() overheadCost?: string;
  @IsOptional() @Text(500) remarks?: string;
}

class DailyLogDto {
  @IsOptional() @IsUUID() stageId?: string;
  @IsDateString() logDate: string;
  @IsOptional() @IsUUID() workerId?: string;
  @IsOptional() @IsUUID() machineId?: string;
  @NonNegativeQuantity() targetQty: string;
  @NonNegativeQuantity() actualQty: string;
  @IsOptional() @NonNegativeQuantity() rejectedQty?: string;
  @IsInt() @Min(0) elapsedMinutes: number;
  @IsOptional() @Money() labourCost?: string;
  @IsOptional() @Money() overheadCost?: string;
  @IsOptional() @Text(500) remarks?: string;
}

@Controller('machines')
export class MachinesController {
  @Can('machines', 'view')
  @Get()
  list(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = branchPredicate(user, 'machines', 'view', 'm.branch_id', params);
    return rows(pool,
      `SELECT m.*, b.name AS branch_name,
              coalesce((SELECT sum(d.downtime_minutes)::int FROM machine_downtimes d WHERE d.machine_id = m.id), 0) AS total_downtime_minutes
         FROM machines m JOIN branches b ON b.id = m.branch_id
        WHERE ${scope} ORDER BY m.code`, params);
  }

  @Can('machines', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CreateMachineDto) {
    return tx(async (db) => {
      if (!mayBranch(user, 'machines', 'create', body.branchId)) throw new ForbiddenException('You cannot add machines to this branch');
      const machine = await insert(db, 'machines', {
        code: body.code.trim(), name: body.name.trim(), department: body.department.trim(), branch_id: body.branchId,
        daily_capacity_units: body.dailyCapacityUnits, daily_capacity_minutes: body.dailyCapacityMinutes, notes: body.notes ?? null,
      });
      await audit(db, user, 'machines.create', 'machines', machine.id, 'success', machine.code);
      return machine;
    });
  }

  @Can('machines', 'edit')
  @Patch(':id')
  update(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateMachineDto) {
    return tx(async (db) => {
      const m = await one(db, `SELECT * FROM machines WHERE id = $1 FOR UPDATE`, [id]);
      if (!m) throw new NotFoundException('Machine not found');
      if (!mayBranch(user, 'machines', 'edit', m.branch_id)) throw new ForbiddenException('Outside branch scope');
      const updated = await update(db, 'machines', id, {
        ...(body.status ? { status: body.status } : {}),
        ...(body.dailyCapacityUnits !== undefined ? { daily_capacity_units: body.dailyCapacityUnits } : {}),
        ...(body.dailyCapacityMinutes !== undefined ? { daily_capacity_minutes: body.dailyCapacityMinutes } : {}),
        ...(body.lastMaintenanceDate ? { last_maintenance_date: body.lastMaintenanceDate } : {}),
        ...(body.nextMaintenanceDate ? { next_maintenance_date: body.nextMaintenanceDate } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      });
      await audit(db, user, 'machines.edit', 'machines', id, 'success', m.code);
      return updated;
    });
  }

  @Can('machines', 'view')
  @Get(':id/downtimes')
  downtimes(@Param('id', ParseUUIDPipe) id: string) {
    return rows(pool,
      `SELECT d.*, u.full_name AS recorded_name, wo.number AS work_order_number
         FROM machine_downtimes d JOIN users u ON u.id = d.recorded_by
         LEFT JOIN work_orders wo ON wo.id = d.work_order_id
        WHERE d.machine_id = $1 ORDER BY d.started_at DESC LIMIT 100`, [id]);
  }

  @Can('machines', 'edit')
  @Post(':id/downtimes')
  recordDowntime(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DowntimeDto) {
    return tx(async (db) => {
      const m = await one(db, `SELECT * FROM machines WHERE id = $1`, [id]);
      if (!m) throw new NotFoundException('Machine not found');
      if (!mayBranch(user, 'machines', 'edit', m.branch_id)) throw new ForbiddenException('Outside branch scope');
      const dt = await insert(db, 'machine_downtimes', {
        machine_id: id, work_order_id: body.workOrderId ?? null, kind: body.kind,
        started_at: body.startedAt, ended_at: body.endedAt ?? null, downtime_minutes: body.downtimeMinutes,
        remarks: body.remarks ?? null, recorded_by: user.id,
      });
      await audit(db, user, 'machines.downtime', 'machines', id, 'success', body.kind, { minutes: body.downtimeMinutes });
      return dt;
    });
  }
}

async function recalcCosts(db: Db, workOrderId: string) {
  const sums = await one(db,
    `SELECT coalesce(sum(labour_cost),0) AS labour, coalesce(sum(overhead_cost),0) AS overhead FROM work_order_stages WHERE work_order_id = $1`, [workOrderId]);
  await db.query(`UPDATE work_orders SET labour_cost_total = $2, overhead_cost_total = $3 WHERE id = $1`, [workOrderId, sums.labour, sums.overhead]);
}

@Controller('work-orders')
export class WorkOrdersController {
  @Can('work_orders', 'view')
  @Get('dashboard')
  async dashboard(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'work_orders', 'view', 'wo', params);
    const byStatus = await rows(pool,
      `SELECT wo.status AS label, count(*)::int AS count, coalesce(sum(wo.target_qty),0) AS qty FROM work_orders wo WHERE ${scope} GROUP BY wo.status ORDER BY wo.status`, params);
    const totals = await one(pool,
      `SELECT count(*)::int AS total_orders,
              coalesce(sum(wo.target_qty),0) AS total_target,
              coalesce(sum(wo.accepted_qty),0) AS total_accepted,
              coalesce(sum(wo.rejected_qty),0) AS total_rejected,
              coalesce(sum(wo.released_qty),0) AS total_released,
              coalesce(sum(wo.material_cost_total + wo.labour_cost_total + wo.overhead_cost_total),0) AS total_cost
         FROM work_orders wo WHERE ${scope}`, params);
    const downtime = await one(pool, `SELECT coalesce(sum(downtime_minutes),0)::int AS minutes FROM machine_downtimes`);
    const openRework = await one(pool, `SELECT count(*)::int AS count FROM rework_orders WHERE status IN ('open','in_progress','qc_pending')`);
    return { byStatus, totals, downtimeMinutes: downtime.minutes, openRework: openRework.count };
  }

  @Can('work_orders', 'view')
  @Get('kanban')
  async kanban(@User() user: CurrentUser) {
    const list = await this.list(user);
    const lanes = ['draft', 'pending_approval', 'approved', 'planned', 'material_ready', 'in_progress', 'qc_pending', 'rework', 'passed', 'completed', 'rejected'];
    return lanes.map((status) => ({ status, items: list.filter((w: any) => w.status === status) }));
  }

  @Can('work_orders', 'view')
  @Get('calendar')
  calendar(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'work_orders', 'view', 'wo', params);
    return rows(pool,
      `SELECT wo.id, wo.number, wo.status, wo.priority, wo.target_qty, wo.planned_start, wo.planned_end,
              p.sku, p.name AS product_name, so.number AS sales_order_number
         FROM work_orders wo JOIN products p ON p.id = wo.product_id LEFT JOIN sales_orders so ON so.id = wo.sales_order_id
        WHERE ${scope} AND (wo.planned_start IS NOT NULL OR wo.planned_end IS NOT NULL)
        ORDER BY coalesce(wo.planned_start, wo.planned_end), wo.number`, params);
  }

  @Can('work_orders', 'view')
  @Get()
  list(@User() user: CurrentUser, @Query('status') status?: string, @Query('salesOrderId') salesOrderId?: string) {
    const params: unknown[] = [];
    const where = [scopeFilter(user, 'work_orders', 'view', 'wo', params)];
    if (status) { params.push(status); where.push(`wo.status = $${params.length}`); }
    if (salesOrderId) { params.push(salesOrderId); where.push(`wo.sales_order_id = $${params.length}`); }
    return rows(pool,
      `SELECT wo.*, p.sku, p.name AS product_name, w.code AS warehouse_code, so.number AS sales_order_number,
              u.full_name AS owner_name
         FROM work_orders wo
         JOIN products p ON p.id = wo.product_id
         JOIN warehouses w ON w.id = wo.warehouse_id
         JOIN users u ON u.id = wo.owner_id
         LEFT JOIN sales_orders so ON so.id = wo.sales_order_id
        WHERE ${where.join(' AND ')} ORDER BY wo.created_at DESC LIMIT 200`, params);
  }

  @Can('work_orders', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const wo = await findScoped<any>(pool, user, 'work_orders', 'work_orders', 'view', id);
    const product = await one(pool, `SELECT id, sku, name, unit_code FROM products WHERE id = $1`, [wo.product_id]);
    const warehouse = await one(pool, `SELECT id, code, name FROM warehouses WHERE id = $1`, [wo.warehouse_id]);
    const salesOrder = wo.sales_order_id ? await one(pool, `SELECT id, number, status FROM sales_orders WHERE id = $1`, [wo.sales_order_id]) : null;
    const materials = await rows(pool,
      `SELECT wm.*, p.sku, p.name, p.unit_code
         FROM work_order_materials wm JOIN products p ON p.id = wm.component_id
        WHERE wm.work_order_id = $1 ORDER BY p.sku`, [id]);
    const stages = await rows(pool,
      `SELECT s.*, u.full_name AS assigned_name, m.code AS machine_code, m.name AS machine_name
         FROM work_order_stages s LEFT JOIN users u ON u.id = s.assigned_to LEFT JOIN machines m ON m.id = s.machine_id
        WHERE s.work_order_id = $1 ORDER BY s.sequence_no`, [id]);
    const dailyLogs = await rows(pool,
      `SELECT l.*, u.full_name AS worker_name, s.stage_name FROM production_daily_logs l
         LEFT JOIN users u ON u.id = l.worker_id LEFT JOIN work_order_stages s ON s.id = l.stage_id
        WHERE l.work_order_id = $1 ORDER BY l.log_date DESC, l.created_at DESC LIMIT 100`, [id]);
    const materialTxns = await rows(pool,
      `SELECT t.*, p.sku, u.full_name AS actor_name FROM work_order_material_txns t
         JOIN products p ON p.id = t.component_id JOIN users u ON u.id = t.actor_id
        WHERE t.work_order_id = $1 ORDER BY t.id DESC LIMIT 100`, [id]);
    const inspections = await rows(pool,
      `SELECT fi.*, u.full_name AS inspector_name FROM final_inspections fi JOIN users u ON u.id = fi.inspector_id
        WHERE fi.work_order_id = $1 ORDER BY fi.inspected_at DESC`, [id]);
    const reworkOrders = await rows(pool,
      `SELECT * FROM rework_orders WHERE work_order_id = $1 ORDER BY created_at DESC`, [id]);
    const releases = await rows(pool,
      `SELECT qr.*, u.full_name AS approved_name FROM qc_releases qr JOIN users u ON u.id = qr.approved_by
        WHERE qr.work_order_id = $1 ORDER BY qr.approved_at DESC`, [id]);
    const events = await rows(pool,
      `SELECT e.*, u.full_name AS actor_name FROM document_events e LEFT JOIN users u ON u.id = e.actor_id
        WHERE e.entity_type = 'work_order' AND e.entity_id = $1 ORDER BY e.id`, [id]);
    return {
      ...wo, product, warehouse, salesOrder, materials, stages, dailyLogs, materialTxns, inspections, reworkOrders, releases, events,
      actions: {
        submit: wo.status === 'draft' && mayBranch(user, 'work_orders', 'submit', wo.branch_id),
        approve: wo.status === 'pending_approval' && wo.created_by !== user.id && mayBranch(user, 'work_orders', 'approve', wo.branch_id),
        reject: wo.status === 'pending_approval' && wo.created_by !== user.id && mayBranch(user, 'work_orders', 'reject', wo.branch_id),
        cancel: !['completed', 'cancelled'].includes(wo.status) && mayBranch(user, 'work_orders', 'cancel', wo.branch_id),
        issue: ['approved', 'planned', 'material_ready', 'in_progress', 'rework'].includes(wo.status) && mayBranch(user, 'production', 'edit', wo.branch_id),
        inspect: ['qc_pending', 'in_progress', 'rework', 'passed'].includes(wo.status) && mayBranch(user, 'final_qc', 'create', wo.branch_id),
      },
    };
  }

  @Can('work_orders', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CreateWorkOrderDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'work_order:create', async (db) => {
      const wh = await one(db, `SELECT * FROM warehouses WHERE id = $1 AND is_active`, [body.warehouseId]);
      if (!wh) throw new BadRequestException('Warehouse not found');
      if (!mayBranch(user, 'work_orders', 'create', wh.branch_id)) throw new ForbiddenException('Cannot create work order for this branch');
      if (body.source === 'sales_order' && !body.salesOrderId) throw new BadRequestException('Select the linked sales order');
      if (body.salesOrderId) {
        const so = await one(db, `SELECT id, status FROM sales_orders WHERE id = $1`, [body.salesOrderId]);
        if (!so || so.status !== 'approved') throw new ConflictException('Work orders can only link to approved sales orders');
      }
      const bom = await one(db, `SELECT * FROM boms WHERE product_id = $1 AND status = 'approved' ORDER BY version DESC LIMIT 1`, [body.productId]);
      if (!bom) throw new ConflictException('An approved BOM is required before creating a work order');

      const number = await nextNumber(db, 'work_order');
      const batchNo = body.batchNo?.trim() || number;
      const wo = await insert(db, 'work_orders', {
        number, source: body.source, sales_order_id: body.salesOrderId ?? null, sales_order_line_id: body.salesOrderLineId ?? null,
        product_id: body.productId, bom_id: bom.id, bom_version: bom.version, warehouse_id: wh.id, branch_id: wh.branch_id,
        owner_id: user.id, batch_no: batchNo, priority: body.priority ?? 'normal', target_qty: body.targetQty,
        planned_start: body.plannedStart ?? null, planned_end: body.plannedEnd ?? null, notes: body.notes ?? null, created_by: user.id,
      });

      const components = await rows(db, `SELECT * FROM bom_components WHERE bom_id = $1 ORDER BY line_no`, [bom.id]);
      for (const c of components) {
        const required = D(body.targetQty).times(c.quantity_per).times(D(1).plus(D(c.waste_pct).div(100))).toDecimalPlaces(3, Decimal.ROUND_UP);
        await insert(db, 'work_order_materials', { work_order_id: wo.id, component_id: c.component_id, required_qty: required.toFixed(3) });
      }

      const routes = await rows(db, `SELECT * FROM bom_routes WHERE bom_id = $1 ORDER BY sequence_no`, [bom.id]);
      const stagesToUse = routes.length ? routes : DEFAULT_STAGES;
      for (const s of stagesToUse) {
        await insert(db, 'work_order_stages', {
          work_order_id: wo.id, sequence_no: s.sequence_no, stage_code: s.stage_code, stage_name: s.stage_name,
          department: s.department ?? null, target_qty: body.targetQty,
        });
      }

      await docEvent(db, 'work_order', wo.id, user, 'draft', `Created using BOM v${bom.version}`);
      if (body.salesOrderId) await orderEvent(db, user, body.salesOrderId, 'Production', 'Work order created', `${number} for ${body.targetQty} units`, 'work_order', wo.id);
      await audit(db, user, 'work_orders.create', 'work_orders', wo.id, 'success', number, { bomVersion: bom.version });
      return wo;
    });
  }

  @Can('work_orders', 'submit')
  @Post(':id/submit')
  submit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionRemarksDto) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'submit', id, true);
      if (wo.status !== 'draft') throw new ConflictException('Only draft work orders can be submitted');
      if (wo.version !== body.version) throw new ConflictException('Work order was updated; reload and try again');
      const updated = await update(db, 'work_orders', id, { status: 'pending_approval', version: wo.version + 1 });
      await docEvent(db, 'work_order', id, user, 'pending_approval', body.remarks ?? 'Submitted for approval');
      await notifyWith(db, 'work_orders', 'approve', wo.branch_id, `${wo.number} is waiting for approval`, `/production/work-orders/${id}`, [user.id]);
      return updated;
    });
  }

  @Can('work_orders', 'approve')
  @Post(':id/approve')
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionRemarksDto) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'approve', id, true);
      if (wo.status !== 'pending_approval') throw new ConflictException('Work order is not awaiting approval');
      if (wo.version !== body.version) throw new ConflictException('Work order was updated; reload and try again');
      if (wo.created_by === user.id) {
        await audit(db, user, 'work_orders.approve', 'work_orders', id, 'denied', 'Self-approval blocked');
        throw new ForbiddenException('You cannot approve a work order you created');
      }
      const updated = await update(db, 'work_orders', id, {
        status: 'approved', approved_by: user.id, approved_at: new Date(), version: wo.version + 1,
      });
      await docEvent(db, 'work_order', id, user, 'approved', body.remarks ?? 'Approved for production');
      await audit(db, user, 'work_orders.approve', 'work_orders', id, 'success', wo.number);
      await notifyUsers(db, [wo.created_by, wo.owner_id], `${wo.number} approved for production`, `/production/work-orders/${id}`);
      return updated;
    });
  }

  @Can('work_orders', 'reject')
  @Post(':id/reject')
  reject(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionRemarksDto) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'reject', id, true);
      if (wo.status !== 'pending_approval') throw new ConflictException('Work order is not awaiting approval');
      if (wo.created_by === user.id) throw new ForbiddenException('You cannot reject a work order you created');
      if (!body.remarks?.trim()) throw new BadRequestException('Remarks are required when rejecting');
      const updated = await update(db, 'work_orders', id, { status: 'draft', version: wo.version + 1 });
      await docEvent(db, 'work_order', id, user, 'rejected', body.remarks);
      await audit(db, user, 'work_orders.reject', 'work_orders', id, 'success', body.remarks);
      return updated;
    });
  }

  @Can('production', 'edit')
  @Post(':id/reserve-materials')
  reserveMaterials(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'view', id, true);
      if (!['approved', 'planned', 'material_ready', 'in_progress'].includes(wo.status)) {
        throw new ConflictException('Approve the work order before reserving materials');
      }
      const mats = await rows(db, `SELECT * FROM work_order_materials WHERE work_order_id = $1`, [id]);
      let allCovered = true;
      for (const m of mats) {
        const needed = Decimal.max(0, D(m.required_qty).minus(m.issued_qty).minus(m.reserved_qty));
        if (needed.lte(0)) continue;
        const res = await reserveStock(db, user, {
          productId: m.component_id, warehouseId: wo.warehouse_id, kind: 'material', quantity: needed.toFixed(3),
          salesOrderId: wo.sales_order_id, salesOrderLineId: wo.sales_order_line_id, remarks: `Reserved for ${wo.number}`,
        });
        const got = res ? D(res.quantity) : D(0);
        await db.query(`UPDATE work_order_materials SET reserved_qty = reserved_qty + $2 WHERE id = $1`, [m.id, qty(got)]);
        if (got.lt(needed)) allCovered = false;
      }
      if (allCovered && ['approved', 'planned'].includes(wo.status)) {
        await db.query(`UPDATE work_orders SET status = 'material_ready' WHERE id = $1`, [id]);
      }
      await docEvent(db, 'work_order', id, user, allCovered ? 'material_ready' : 'materials_reserved', allCovered ? 'All materials reserved' : 'Partial reservation completed');
      return { allCovered };
    });
  }

  @Can('production', 'edit')
  @Post(':id/issue-material')
  issueMaterial(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: MaterialTxnDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, `wo.issue.${id}`, async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'view', id, true);
      if (!['approved', 'planned', 'material_ready', 'in_progress', 'rework'].includes(wo.status)) {
        throw new ConflictException('Materials can only be issued to an approved or active work order');
      }
      const mat = await one(db, `SELECT * FROM work_order_materials WHERE work_order_id = $1 AND component_id = $2 FOR UPDATE`, [id, body.componentId]);
      if (!mat) throw new BadRequestException('Component is not in this work order BOM');
      await lockStock(db, [[body.componentId, wo.warehouse_id]]);
      const avail = await availability(db, body.componentId, wo.warehouse_id);
      const amount = D(body.quantity);
      if (avail.onHand.lt(amount)) {
        throw new BadRequestException(`Insufficient available stock (${avail.onHand.toFixed(3)} on hand; quarantined/rejected stock cannot be issued)`);
      }
      const groupId = randomUUID();
      let totalValue = D(0);
      for (const pick of await pickStock(db, body.componentId, wo.warehouse_id, amount, 'available')) {
        const entry = await postLedger(db, user, {
          txnType: 'issue', productId: body.componentId, warehouseId: wo.warehouse_id, binId: pick.binId, batchNo: pick.batchNo,
          status: 'available', quantity: pick.quantity.negated().toString(), referenceType: 'work_order', referenceId: id,
          salesOrderId: wo.sales_order_id, salesOrderLineId: wo.sales_order_line_id, remarks: body.remarks ?? `Issued to ${wo.number}`, groupId,
        });
        totalValue = totalValue.plus(D(entry.value).abs());
      }
      await insert(db, 'work_order_material_txns', {
        work_order_id: id, component_id: body.componentId, txn_type: 'issue', quantity: qty(amount),
        value: totalValue.toFixed(2), ledger_group_id: groupId, remarks: body.remarks ?? null, actor_id: user.id,
      });
      await db.query(`UPDATE work_order_materials SET issued_qty = issued_qty + $2 WHERE id = $1`, [mat.id, qty(amount)]);
      await db.query(
        `UPDATE work_orders SET material_cost_total = material_cost_total + $2,
           status = CASE WHEN status IN ('approved','planned','material_ready') THEN 'in_progress' ELSE status END,
           actual_start = coalesce(actual_start, now())
         WHERE id = $1`, [id, totalValue.toFixed(2)],
      );
      await docEvent(db, 'work_order', id, user, 'material_issued', `Issued ${qty(amount)}`, { componentId: body.componentId, value: totalValue.toFixed(2) });
      await audit(db, user, 'work_orders.issue_material', 'work_orders', id, 'success', `${qty(amount)} issued`);
      return { ok: true, groupId, value: totalValue.toFixed(2) };
    });
  }

  @Can('production', 'edit')
  @Post(':id/return-material')
  returnMaterial(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: MaterialTxnDto) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'view', id, true);
      const mat = await one(db, `SELECT * FROM work_order_materials WHERE work_order_id = $1 AND component_id = $2 FOR UPDATE`, [id, body.componentId]);
      if (!mat) throw new BadRequestException('Component is not in this work order BOM');
      const maxReturn = D(mat.issued_qty).minus(mat.returned_qty).minus(mat.wastage_qty);
      if (D(body.quantity).gt(maxReturn)) throw new BadRequestException(`Only ${maxReturn.toFixed(3)} is eligible to return`);
      await lockStock(db, [[body.componentId, wo.warehouse_id]]);
      const groupId = randomUUID();
      const prod = await one(db, `SELECT standard_cost FROM products WHERE id = $1`, [body.componentId]);
      const entry = await postLedger(db, user, {
        txnType: 'return_to_stock', productId: body.componentId, warehouseId: wo.warehouse_id, status: 'available',
        quantity: qty(body.quantity), unitCost: prod.standard_cost ?? '0', referenceType: 'work_order', referenceId: id,
        salesOrderId: wo.sales_order_id, salesOrderLineId: wo.sales_order_line_id, remarks: body.remarks ?? `Returned from ${wo.number}`, groupId,
      });
      await insert(db, 'work_order_material_txns', {
        work_order_id: id, component_id: body.componentId, txn_type: 'return', quantity: qty(body.quantity),
        value: entry.value, ledger_group_id: groupId, remarks: body.remarks ?? null, actor_id: user.id,
      });
      await db.query(`UPDATE work_order_materials SET returned_qty = returned_qty + $2 WHERE id = $1`, [mat.id, qty(body.quantity)]);
      await docEvent(db, 'work_order', id, user, 'material_returned', `Returned ${qty(body.quantity)}`);
      return { ok: true, groupId };
    });
  }

  @Can('production', 'edit')
  @Post(':id/wastage')
  recordWastage(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: MaterialTxnDto) {
    return tx(async (db) => {
      const mat = await one(db, `SELECT * FROM work_order_materials WHERE work_order_id = $1 AND component_id = $2 FOR UPDATE`, [id, body.componentId]);
      if (!mat) throw new BadRequestException('Component is not in this work order BOM');
      await insert(db, 'work_order_material_txns', {
        work_order_id: id, component_id: body.componentId, txn_type: 'wastage', quantity: qty(body.quantity),
        value: '0', remarks: body.remarks ?? null, actor_id: user.id,
      });
      await db.query(`UPDATE work_order_materials SET wastage_qty = wastage_qty + $2 WHERE id = $1`, [mat.id, qty(body.quantity)]);
      await docEvent(db, 'work_order', id, user, 'wastage_recorded', `Wastage ${qty(body.quantity)}: ${body.remarks ?? ''}`);
      return { ok: true };
    });
  }

  @Can('production', 'edit')
  @Patch(':id/stages/:stageId')
  updateStage(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('stageId', ParseUUIDPipe) stageId: string, @Body() body: UpdateStageDto) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'view', id, true);
      const stage = await one(db, `SELECT * FROM work_order_stages WHERE id = $1 AND work_order_id = $2 FOR UPDATE`, [stageId, id]);
      if (!stage) throw new NotFoundException('Stage not found');
      const updated = await update(db, 'work_order_stages', stageId, {
        ...(body.assignedTo !== undefined ? { assigned_to: body.assignedTo } : {}),
        ...(body.machineId !== undefined ? { machine_id: body.machineId } : {}),
        ...(body.status ? { status: body.status } : {}),
        ...(body.outputQty !== undefined ? { output_qty: body.outputQty } : {}),
        ...(body.rejectedQty !== undefined ? { rejected_qty: body.rejectedQty } : {}),
        ...(body.elapsedMinutes !== undefined ? { elapsed_minutes: body.elapsedMinutes } : {}),
        ...(body.labourCost !== undefined ? { labour_cost: body.labourCost } : {}),
        ...(body.overheadCost !== undefined ? { overhead_cost: body.overheadCost } : {}),
        ...(body.remarks !== undefined ? { remarks: body.remarks } : {}),
        ...(body.status === 'in_progress' && !stage.started_at ? { started_at: new Date() } : {}),
        ...(body.status === 'completed' ? { completed_at: new Date() } : {}),
      });
      await recalcCosts(db, id);
      const allStages = await rows(db, `SELECT status, output_qty FROM work_order_stages WHERE work_order_id = $1 ORDER BY sequence_no`, [id]);
      const allDone = allStages.length > 0 && allStages.every((s) => s.status === 'completed');
      if (allDone && ['in_progress', 'material_ready', 'approved'].includes(wo.status)) {
        const lastOut = allStages[allStages.length - 1].output_qty;
        await db.query(`UPDATE work_orders SET status = 'qc_pending', completed_qty = greatest(completed_qty, $2), actual_end = now() WHERE id = $1`, [id, lastOut]);
        await docEvent(db, 'work_order', id, user, 'qc_pending', 'All stages completed; sent to Final QC');
        await notifyWith(db, 'final_qc', 'create', wo.branch_id, `${wo.number} is ready for final quality inspection`, `/production/qc`, [user.id]);
      } else if (body.status === 'in_progress' && ['approved', 'planned', 'material_ready'].includes(wo.status)) {
        await db.query(`UPDATE work_orders SET status = 'in_progress', actual_start = coalesce(actual_start, now()) WHERE id = $1`, [id]);
      }
      return updated;
    });
  }

  @Can('production', 'edit')
  @Post(':id/daily-logs')
  addDailyLog(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DailyLogDto) {
    return tx(async (db) => {
      await findScoped<any>(db, user, 'work_orders', 'work_orders', 'view', id);
      return insert(db, 'production_daily_logs', {
        work_order_id: id, stage_id: body.stageId ?? null, log_date: body.logDate, worker_id: body.workerId ?? user.id,
        machine_id: body.machineId ?? null, target_qty: body.targetQty, actual_qty: body.actualQty,
        rejected_qty: body.rejectedQty ?? '0', elapsed_minutes: body.elapsedMinutes,
        labour_cost: body.labourCost ?? '0', overhead_cost: body.overheadCost ?? '0', remarks: body.remarks ?? null, created_by: user.id,
      });
    });
  }

  @Can('production', 'edit')
  @Post(':id/send-to-qc')
  sendToQc(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { completedQty?: string; remarks?: string }) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'view', id, true);
      if (!['in_progress', 'material_ready', 'approved', 'rework'].includes(wo.status)) {
        throw new ConflictException('Work order cannot be sent to QC from this state');
      }
      const nextCompleted = body.completedQty ?? wo.target_qty;
      const updated = await update(db, 'work_orders', id, {
        status: 'qc_pending', completed_qty: nextCompleted, actual_end: new Date(), version: wo.version + 1,
      });
      await docEvent(db, 'work_order', id, user, 'qc_pending', body.remarks ?? `Sent ${nextCompleted} units for final QC`);
      await notifyWith(db, 'final_qc', 'create', wo.branch_id, `${wo.number} is waiting for Final QC`, `/production/qc`, [user.id]);
      return updated;
    });
  }

  @Can('work_orders', 'cancel')
  @Post(':id/cancel')
  cancel(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: VersionRemarksDto) {
    return tx(async (db) => {
      const wo = await findScoped<any>(db, user, 'work_orders', 'work_orders', 'cancel', id, true);
      if (['completed', 'cancelled'].includes(wo.status)) throw new ConflictException('Cannot cancel this work order');
      if (!body.remarks?.trim()) throw new BadRequestException('Remarks are required when cancelling');
      const updated = await update(db, 'work_orders', id, { status: 'cancelled', version: wo.version + 1 });
      await docEvent(db, 'work_order', id, user, 'cancelled', body.remarks);
      await audit(db, user, 'work_orders.cancel', 'work_orders', id, 'success', body.remarks);
      return updated;
    });
  }

  @Can('work_orders', 'export')
  @Get(':id/export')
  async export(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format = 'pdf') {
    const wo = await this.detail(user, id);
    const report: TableReport = {
      title: 'Work Order',
      number: wo.number,
      fields: [
        ['Product', `${wo.product.sku} — ${wo.product.name}`],
        ['BOM version', `v${wo.bom_version}`],
        ['Batch', wo.batch_no],
        ['Target qty', String(wo.target_qty)],
        ['Accepted / Released', `${wo.accepted_qty} / ${wo.released_qty}`],
        ['Status', wo.status],
        ['Sales order', wo.salesOrder?.number ?? 'Replenishment'],
      ],
      columns: [
        { key: 'sku', label: 'Component SKU', weight: 1.2 },
        { key: 'required_qty', label: 'Required', numeric: true, weight: 0.9 },
        { key: 'issued_qty', label: 'Issued', numeric: true, weight: 0.9 },
        { key: 'returned_qty', label: 'Returned', numeric: true, weight: 0.9 },
        { key: 'wastage_qty', label: 'Wastage', numeric: true, weight: 0.9 },
      ],
      rows: wo.materials,
      notes: `Material: ${wo.material_cost_total} | Labour: ${wo.labour_cost_total} | Overhead: ${wo.overhead_cost_total}`,
    };
    const isXlsx = format === 'xlsx';
    const body = isXlsx ? await tableXlsx(report) : await tablePdf(report);
    return new StreamableFile(body, {
      type: isXlsx ? XLSX_TYPE : 'application/pdf',
      disposition: `attachment; filename="${wo.number}.${isXlsx ? 'xlsx' : 'pdf'}"`,
    });
  }
}
