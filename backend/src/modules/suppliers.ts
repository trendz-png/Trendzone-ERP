/** PUR-08: supplier master with contacts, catalogue rates, approval and performance history. */
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { IsBoolean, IsEmail, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { Can, CurrentUser, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx } from '../common/db';
import { DateOnly, Money, Quantity, Text } from '../common/validation';
import { docEvent } from '../common/workflow';

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

class SupplierBase {
  @Text() name: string;
  @IsOptional() @Matches(GSTIN, { message: 'gstin is not in GSTIN format' }) gstin?: string;
  @IsOptional() @Matches(/^[A-Z]{5}\d{4}[A-Z]$/, { message: 'pan is not in PAN format' }) pan?: string;
  @IsOptional() @Text(500) address?: string;
  @IsOptional() @Text(60) state?: string;
  @IsOptional() @Text() contactPerson?: string;
  @IsOptional() @Text(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) creditDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(365) leadTimeDays?: number;
  @IsOptional() @Text(300) paymentTerms?: string;
  @IsOptional() @Text(2000) notes?: string;
}
class CreateSupplierDto extends SupplierBase {
  @Text(30) code: string;
}
class UpdateSupplierDto extends SupplierBase {
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class ContactDto {
  @Text() name: string;
  @IsOptional() @Text() designation?: string;
  @IsOptional() @Text(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
}
class CatalogueDto {
  @IsUUID() productId: string;
  @IsOptional() @Text(60) supplierSku?: string;
  @Money() rate: string;
  @IsOptional() @Quantity() minOrderQty?: string;
  @IsOptional() @IsInt() @Min(0) @Max(365) leadTimeDays?: number;
  @IsOptional() @DateOnly() validFrom?: string;
  @IsOptional() @DateOnly() validTo?: string;
  @IsOptional() @Text(60) qualityGrade?: string;
}
class DecisionDto {
  @IsOptional() @Text(1000) remarks?: string;
}

const baseRow = (body: SupplierBase) => ({
  name: body.name, gstin: body.gstin ?? null, pan: body.pan ?? null, address: body.address ?? null, state: body.state ?? null,
  contact_person: body.contactPerson ?? null, phone: body.phone ?? null, email: body.email ?? null,
  credit_days: body.creditDays ?? 0, lead_time_days: body.leadTimeDays ?? 0, payment_terms: body.paymentTerms ?? null, notes: body.notes ?? null,
});

/** Quality and delivery history, computed from receipts and inspections. One row per supplier, or only the one asked for. */
export const supplierPerformance = (db: Db, supplierId?: string) =>
  rows(db,
    `SELECT s.id, s.code, s.name, s.approval_status,
            (SELECT count(*)::int FROM purchase_orders po WHERE po.supplier_id = s.id AND po.status IN ('issued','partially_received','received','closed')) AS orders,
            (SELECT coalesce(sum(po.total),0) FROM purchase_orders po WHERE po.supplier_id = s.id AND po.status IN ('issued','partially_received','received','closed')) AS ordered_value,
            coalesce(g.received,0) AS received_qty, coalesce(g.accepted,0) AS accepted_qty, coalesce(g.rejected,0) AS rejected_qty,
            CASE WHEN coalesce(g.accepted,0) + coalesce(g.rejected,0) > 0 THEN round(g.accepted * 100 / (g.accepted + g.rejected), 1) END AS quality_pct,
            coalesce(g.lines,0) AS receipt_lines, coalesce(g.on_time,0) AS on_time_lines,
            CASE WHEN coalesce(g.lines,0) > 0 THEN round(g.on_time * 100.0 / g.lines, 1) END AS on_time_pct,
            round(g.avg_lead_days, 1) AS avg_lead_days,
            (SELECT count(*)::int FROM supplier_invoices i WHERE i.supplier_id = s.id AND i.status IN ('exception','authorized_exception')) AS invoice_exceptions
       FROM suppliers s
       LEFT JOIN LATERAL (
         SELECT sum(gl.quantity) AS received, sum(gl.accepted_qty) AS accepted, sum(gl.rejected_qty) AS rejected, count(*)::int AS lines,
                count(*) FILTER (WHERE pl.delivery_date IS NULL OR g.received_on <= pl.delivery_date)::int AS on_time,
                avg(g.received_on - po.issued_at::date) AS avg_lead_days
           FROM grn_lines gl JOIN grns g ON g.id = gl.grn_id AND g.status = 'posted'
           JOIN purchase_order_lines pl ON pl.id = gl.po_line_id JOIN purchase_orders po ON po.id = pl.purchase_order_id
          WHERE g.supplier_id = s.id) g ON true
      WHERE ($1::uuid IS NULL OR s.id = $1) ORDER BY s.code`, [supplierId ?? null]);

@Controller('suppliers')
export class SuppliersController {
  @Can('suppliers', 'view')
  @Get()
  list(@Query('q') q?: string, @Query('status') status?: string) {
    return rows(pool,
      `SELECT s.*, (SELECT count(*)::int FROM supplier_catalogue c WHERE c.supplier_id = s.id AND c.is_active) AS catalogue_items
         FROM suppliers s WHERE ($1::text IS NULL OR s.approval_status = $1) AND ($2::text IS NULL OR s.name ILIKE $2 OR s.code ILIKE $2 OR s.gstin ILIKE $2)
        ORDER BY s.code`, [status || null, q ? `%${q}%` : null]);
  }

  @Can('suppliers', 'view')
  @Get(':id')
  async detail(@Param('id', ParseUUIDPipe) id: string, @User() user: CurrentUser) {
    const supplier = await one(pool, `SELECT * FROM suppliers WHERE id = $1`, [id]);
    if (!supplier) throw new NotFoundException('Supplier not found');
    const mine = supplier.created_by === user.id;
    return {
      ...supplier,
      contacts: await rows(pool, `SELECT * FROM supplier_contacts WHERE supplier_id = $1 ORDER BY is_primary DESC, name`, [id]),
      catalogue: await rows(pool,
        `SELECT c.*, p.sku, p.name AS product_name, p.unit_code FROM supplier_catalogue c JOIN products p ON p.id = c.product_id
          WHERE c.supplier_id = $1 ORDER BY p.sku, c.valid_from DESC`, [id]),
      performance: (await supplierPerformance(pool, id))[0],
      orders: await rows(pool,
        `SELECT id, number, status, total, created_at FROM purchase_orders WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]),
      events: await rows(pool,
        `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'supplier' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: {
        approve: {
          allowed: supplier.approval_status !== 'approved' && !!user.permissions['suppliers:approve'] && !mine,
          reason: mine ? 'You cannot approve a supplier you created' : supplier.approval_status === 'approved' ? 'Already approved' : undefined,
        },
        block: { allowed: supplier.approval_status !== 'blocked' && !!user.permissions['suppliers:approve'] },
      },
    };
  }

  @Can('suppliers', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CreateSupplierDto) {
    return tx(async (db) => {
      const supplier = await insert(db, 'suppliers', { code: body.code, ...baseRow(body), created_by: user.id });
      await docEvent(db, 'supplier', supplier.id, user, 'Created; awaiting approval');
      await audit(db, user, 'suppliers.create', 'suppliers', supplier.id);
      return { id: supplier.id };
    });
  }

  @Can('suppliers', 'edit')
  @Patch(':id')
  update(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateSupplierDto) {
    return tx(async (db) => {
      const before = await one(db, `SELECT * FROM suppliers WHERE id = $1 FOR UPDATE`, [id]);
      if (!before) throw new NotFoundException('Supplier not found');
      const values: Record<string, unknown> = { ...baseRow(body), is_active: body.isActive };
      const keys = Object.keys(values).filter((key) => values[key] !== undefined);
      await db.query(`UPDATE suppliers SET ${keys.map((key, i) => `${key} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...keys.map((key) => values[key])]);
      await docEvent(db, 'supplier', id, user, 'Details changed');
      await audit(db, user, 'suppliers.update', 'suppliers', id, 'success', null, { before });
      return { ok: true };
    });
  }

  @Can('suppliers', 'approve')
  @Post(':id/approve')
  async approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionDto) {
    const refusal = await tx(async (db) => {
      const supplier = await one(db, `SELECT * FROM suppliers WHERE id = $1 FOR UPDATE`, [id]);
      if (!supplier) throw new NotFoundException('Supplier not found');
      if (supplier.approval_status === 'approved') throw new ConflictException('This supplier is already approved');
      if (supplier.created_by === user.id) return 'You cannot approve a supplier you created';
      await db.query(`UPDATE suppliers SET approval_status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, user.id]);
      await docEvent(db, 'supplier', id, user, 'Approved', body.remarks);
      await audit(db, user, 'suppliers.approve', 'suppliers', id, 'success', body.remarks);
      return undefined;
    });
    if (refusal) {
      await audit(pool, user, 'suppliers.approve', 'suppliers', id, 'denied', refusal);
      throw new ForbiddenException(refusal);
    }
    return { ok: true };
  }

  /** A blocked supplier cannot receive RFQs or purchase orders. Orders already issued are not touched. */
  @Can('suppliers', 'approve')
  @Post(':id/block')
  block(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionDto) {
    if (!body.remarks) throw new BadRequestException('Give a reason');
    return tx(async (db) => {
      const done = await one(db, `UPDATE suppliers SET approval_status = 'blocked', approved_by = NULL, approved_at = NULL WHERE id = $1 RETURNING id`, [id]);
      if (!done) throw new NotFoundException('Supplier not found');
      await docEvent(db, 'supplier', id, user, 'Blocked', body.remarks);
      await audit(db, user, 'suppliers.block', 'suppliers', id, 'success', body.remarks);
      return { ok: true };
    });
  }

  @Can('suppliers', 'edit')
  @Post(':id/contacts')
  addContact(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ContactDto) {
    return tx(async (db) => {
      if (!(await one(db, `SELECT 1 FROM suppliers WHERE id = $1`, [id]))) throw new NotFoundException('Supplier not found');
      if (body.isPrimary) await db.query(`UPDATE supplier_contacts SET is_primary = false WHERE supplier_id = $1`, [id]);
      const row = await insert(db, 'supplier_contacts', {
        supplier_id: id, name: body.name, designation: body.designation, phone: body.phone, email: body.email, is_primary: body.isPrimary ?? false,
      });
      await audit(db, user, 'suppliers.contact_add', 'suppliers', id);
      return { id: row.id };
    });
  }

  @Can('suppliers', 'edit')
  @Delete(':id/contacts/:contactId')
  removeContact(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    return tx(async (db) => {
      await db.query(`DELETE FROM supplier_contacts WHERE id = $1 AND supplier_id = $2`, [contactId, id]);
      await audit(db, user, 'suppliers.contact_remove', 'suppliers', id, 'success', null, { contactId });
      return { ok: true };
    });
  }

  @Can('suppliers', 'edit')
  @Post(':id/catalogue')
  addCatalogue(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CatalogueDto) {
    return tx(async (db) => {
      if (!(await one(db, `SELECT 1 FROM suppliers WHERE id = $1`, [id]))) throw new NotFoundException('Supplier not found');
      const row = await insert(db, 'supplier_catalogue', {
        supplier_id: id, product_id: body.productId, supplier_sku: body.supplierSku, rate: body.rate, min_order_qty: body.minOrderQty ?? '0',
        lead_time_days: body.leadTimeDays, valid_from: body.validFrom, valid_to: body.validTo, quality_grade: body.qualityGrade,
      });
      await audit(db, user, 'suppliers.catalogue_add', 'suppliers', id, 'success', null, body);
      return { id: row.id };
    });
  }

  /** Rates are history: a changed rate is a new row with a new start date. Retiring a row keeps it. */
  @Can('suppliers', 'edit')
  @Delete(':id/catalogue/:rowId')
  retireCatalogue(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Param('rowId', ParseUUIDPipe) rowId: string) {
    return tx(async (db) => {
      await db.query(`UPDATE supplier_catalogue SET is_active = false WHERE id = $1 AND supplier_id = $2`, [rowId, id]);
      await audit(db, user, 'suppliers.catalogue_retire', 'suppliers', id, 'success', null, { rowId });
      return { ok: true };
    });
  }
}
