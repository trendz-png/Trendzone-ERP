/** PUR-07: supplier invoices and three-way match (PO, accepted GRN, invoice) with exception approval. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, Param, ParseUUIDPipe,
  Post, Put, Query, StreamableFile,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsUUID, Min, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { nextNumber } from '../common/numbering';
import { DateOnly, Money, Quantity, Text } from '../common/validation';
import { docEvent, mayBranch, notifyUsers, notifyWith, once, setting } from '../common/workflow';
import { lineAmounts } from './pricing';

const D = (value: Decimal.Value) => new Decimal(value);

class InvoiceLineDto {
  @IsUUID() poLineId: string;
  @Quantity() quantity: string;
  @Money() unitPrice: string;
}

class CreateInvoiceDto {
  @IsUUID() purchaseOrderId: string;
  @Text(100) supplierInvoiceNo: string;
  @DateOnly() invoiceDate: string;
  @DateOnly() dueDate: string;
  @Money() billedTotal: string;
  @IsOptional() @Text(2000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => InvoiceLineDto) lines: InvoiceLineDto[];
}

class UpdateInvoiceDto {
  @IsInt() @Min(1) version: number;
  @Text(100) supplierInvoiceNo: string;
  @DateOnly() invoiceDate: string;
  @DateOnly() dueDate: string;
  @Money() billedTotal: string;
  @IsOptional() @Text(2000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => InvoiceLineDto) lines: InvoiceLineDto[];
}

class DecideDto {
  @IsInt() @Min(1) version: number;
  @IsOptional() @Text(1000) remarks?: string;
}

class CancelDto {
  @IsInt() @Min(1) version: number;
  @Text(1000) remarks: string;
}

interface MatchIssue {
  code: string;
  lineNo?: number;
  sku?: string;
  message: string;
  expected?: string;
  actual?: string;
}

async function computeLines(db: Db, poId: string, lines: InvoiceLineDto[]) {
  const poLines = await rows(db,
    `SELECT l.*, p.sku, p.name AS product_name FROM purchase_order_lines l JOIN products p ON p.id = l.product_id WHERE l.purchase_order_id = $1`, [poId]);
  const computed = [];
  for (const [index, line] of lines.entries()) {
    const poLine = poLines.find((pl) => pl.id === line.poLineId);
    if (!poLine) throw new BadRequestException(`Line ${index + 1} does not belong to this purchase order`);
    const amounts = lineAmounts(line.quantity, line.unitPrice, '0', poLine.tax_rate, 'exclusive');
    computed.push({
      line_no: index + 1,
      po_line_id: poLine.id,
      sku: poLine.sku,
      quantity: line.quantity,
      unit_price: line.unitPrice,
      net_amount: amounts.net,
      tax_amount: amounts.tax,
      total_amount: amounts.total,
    });
  }
  const subtotal = computed.reduce((s, l) => s.plus(l.net_amount), D(0)).toFixed(2);
  const tax_total = computed.reduce((s, l) => s.plus(l.tax_amount), D(0)).toFixed(2);
  const total = computed.reduce((s, l) => s.plus(l.total_amount), D(0)).toFixed(2);
  return { computed, subtotal, tax_total, total };
}

async function replaceInvoiceLines(db: Db, invoiceId: string, lines: any[]) {
  await db.query(`DELETE FROM supplier_invoice_lines WHERE invoice_id = $1`, [invoiceId]);
  for (const line of lines) {
    await insert(db, 'supplier_invoice_lines', {
      invoice_id: invoiceId,
      line_no: line.line_no,
      po_line_id: line.po_line_id,
      quantity: line.quantity,
      unit_price: line.unit_price,
      net_amount: line.net_amount,
      tax_amount: line.tax_amount,
      total_amount: line.total_amount,
    });
  }
}

async function evaluateThreeWayMatch(db: Db, invoice: any): Promise<MatchIssue[]> {
  const issues: MatchIssue[] = [];
  const priceTolPct = D(await setting<number>(db, 'invoice_price_tolerance_pct', 0));
  const qtyTolPct = D(await setting<number>(db, 'invoice_qty_tolerance_pct', 0));

  const lines = await rows(db,
    `SELECT il.*, pl.quantity AS po_qty, pl.unit_price AS po_price, pl.accepted_qty, pl.rejected_qty, pl.received_qty, p.sku,
            coalesce((SELECT sum(other.quantity) FROM supplier_invoice_lines other
                        JOIN supplier_invoices si ON si.id = other.invoice_id
                       WHERE other.po_line_id = il.po_line_id AND si.id <> il.invoice_id
                         AND si.status IN ('matched','exception','authorized','authorized_exception')), 0) AS other_invoiced_qty
       FROM supplier_invoice_lines il
       JOIN purchase_order_lines pl ON pl.id = il.po_line_id
       JOIN products p ON p.id = pl.product_id
      WHERE il.invoice_id = $1 ORDER BY il.line_no`, [invoice.id]);

  for (const line of lines) {
    const qty = D(line.quantity);
    const poPrice = D(line.po_price);
    const invPrice = D(line.unit_price);
    const accepted = D(line.accepted_qty);
    const otherInvoiced = D(line.other_invoiced_qty);
    const maxAllowedQty = accepted.minus(otherInvoiced).times(D(1).plus(qtyTolPct.div(100)));

    if (accepted.lte(0)) {
      issues.push({
        code: 'NO_ACCEPTED_GRN', lineNo: line.line_no, sku: line.sku,
        message: `${line.sku}: no accepted GRN quantity yet`,
        expected: '0.000', actual: qty.toFixed(3),
      });
    } else if (qty.gt(maxAllowedQty)) {
      issues.push({
        code: 'QTY_EXCEEDS_ACCEPTED', lineNo: line.line_no, sku: line.sku,
        message: `${line.sku}: invoiced ${qty.toFixed(3)} exceeds accepted available ${Decimal.max(0, accepted.minus(otherInvoiced)).toFixed(3)} (tol ${qtyTolPct}%)`,
        expected: Decimal.max(0, accepted.minus(otherInvoiced)).toFixed(3), actual: qty.toFixed(3),
      });
    }

    const maxAllowedPrice = poPrice.times(D(1).plus(priceTolPct.div(100)));
    if (invPrice.gt(maxAllowedPrice)) {
      issues.push({
        code: 'PRICE_EXCEEDS_PO', lineNo: line.line_no, sku: line.sku,
        message: `${line.sku}: unit price ${invPrice.toFixed(2)} exceeds PO price ${poPrice.toFixed(2)} (tol ${priceTolPct}%)`,
        expected: poPrice.toFixed(2), actual: invPrice.toFixed(2),
      });
    }
  }

  const billed = D(invoice.billed_total);
  const computed = D(invoice.total);
  if (billed.minus(computed).abs().gt(D('0.05'))) {
    issues.push({
      code: 'TOTAL_MISMATCH',
      message: `Billed total ${billed.toFixed(2)} differs from calculated line total ${computed.toFixed(2)}`,
      expected: computed.toFixed(2), actual: billed.toFixed(2),
    });
  }
  return issues;
}

@Controller('supplier-invoices')
export class SupplierInvoicesController {
  @Can('supplier_invoices', 'view')
  @Get()
  list(@User() user: CurrentUser, @Query('status') status?: string, @Query('supplierId') supplierId?: string,
    @Query('purchaseOrderId') purchaseOrderId?: string, @Query('q') q?: string) {
    const params: unknown[] = [];
    const where = [scopeFilter(user, 'supplier_invoices', 'view', 'i', params)];
    if (status) { params.push(status); where.push(`i.status = $${params.length}`); }
    if (supplierId) { params.push(supplierId); where.push(`i.supplier_id = $${params.length}`); }
    if (purchaseOrderId) { params.push(purchaseOrderId); where.push(`i.purchase_order_id = $${params.length}`); }
    if (q?.trim()) {
      params.push(`%${q.trim()}%`);
      where.push(`(i.number ILIKE $${params.length} OR i.supplier_invoice_no ILIKE $${params.length} OR s.name ILIKE $${params.length} OR po.number ILIKE $${params.length})`);
    }
    return rows(pool,
      `SELECT i.*, s.name AS supplier_name, s.code AS supplier_code, po.number AS po_number,
              u.full_name AS owner_name
         FROM supplier_invoices i
         JOIN suppliers s ON s.id = i.supplier_id
         JOIN purchase_orders po ON po.id = i.purchase_order_id
         JOIN users u ON u.id = i.owner_id
        WHERE ${where.join(' AND ')} ORDER BY i.created_at DESC LIMIT 200`, params);
  }

  @Can('supplier_invoices', 'view')
  @Get(':id')
  async get(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const invoice = await findScoped(pool, user, 'supplier_invoices', 'supplier_invoices', 'view', id);
    const supplier = await one(pool, `SELECT id, code, name, gstin, credit_days, payment_terms FROM suppliers WHERE id = $1`, [invoice.supplier_id]);
    const po = await one(pool, `SELECT id, number, status, total, subtotal, tax_total, freight_charges, other_charges FROM purchase_orders WHERE id = $1`, [invoice.purchase_order_id]);
    const lines = await rows(pool,
      `SELECT il.*, pl.quantity AS po_qty, pl.unit_price AS po_price, pl.tax_rate,
              pl.received_qty, pl.accepted_qty, pl.rejected_qty, pl.description, p.sku, p.name AS product_name,
              coalesce((SELECT sum(other.quantity) FROM supplier_invoice_lines other
                          JOIN supplier_invoices si ON si.id = other.invoice_id
                         WHERE other.po_line_id = il.po_line_id AND si.id <> il.invoice_id
                           AND si.status IN ('matched','exception','authorized','authorized_exception')), 0) AS other_invoiced_qty
         FROM supplier_invoice_lines il
         JOIN purchase_order_lines pl ON pl.id = il.po_line_id
         JOIN products p ON p.id = pl.product_id
        WHERE il.invoice_id = $1 ORDER BY il.line_no`, [id]);
    const events = await rows(pool,
      `SELECT e.*, u.full_name AS actor_name FROM document_events e LEFT JOIN users u ON u.id = e.actor_id
        WHERE e.entity_type = 'supplier_invoice' AND e.entity_id = $1 ORDER BY e.id`, [id]);
    const editable = ['draft', 'rejected'].includes(invoice.status) && mayBranch(user, 'supplier_invoices', 'edit', invoice.branch_id);
    const submittable = ['draft', 'rejected'].includes(invoice.status) && mayBranch(user, 'supplier_invoices', 'submit', invoice.branch_id);
    const independent = invoice.created_by !== user.id && invoice.submitted_by !== user.id;
    const decidable = ['matched', 'exception'].includes(invoice.status) && independent;
    const actions = {
      edit: editable,
      submit: submittable,
      authorize: decidable && mayBranch(user, 'supplier_invoices', 'approve', invoice.branch_id),
      reject: decidable && mayBranch(user, 'supplier_invoices', 'reject', invoice.branch_id),
      cancel: !['authorized', 'authorized_exception', 'cancelled'].includes(invoice.status) && mayBranch(user, 'supplier_invoices', 'edit', invoice.branch_id),
    };
    return { invoice, supplier, po, lines, events, actions };
  }

  @Can('supplier_invoices', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CreateInvoiceDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'supplier_invoice:create', async (db) => {
      const po = await one(db, `SELECT * FROM purchase_orders WHERE id = $1`, [body.purchaseOrderId]);
      if (!po) throw new BadRequestException('Purchase order not found');
      if (!mayBranch(user, 'supplier_invoices', 'create', po.branch_id)) throw new ForbiddenException('You cannot record invoices for this branch');
      if (!['issued', 'partially_received', 'received', 'closed'].includes(po.status)) {
        throw new ConflictException('Invoices can only be recorded against an issued purchase order');
      }
      if (body.dueDate < body.invoiceDate) throw new BadRequestException('Due date cannot be before the invoice date');
      const dup = await one(db, `SELECT number FROM supplier_invoices WHERE supplier_id = $1 AND lower(supplier_invoice_no) = lower($2)`,
        [po.supplier_id, body.supplierInvoiceNo.trim()]);
      if (dup) throw new ConflictException(`Supplier invoice number ${body.supplierInvoiceNo} is already recorded as ${dup.number}`);

      const { computed, subtotal, tax_total, total } = await computeLines(db, po.id, body.lines);
      const number = await nextNumber(db, 'supplier_invoice');
      const invoice = await insert(db, 'supplier_invoices', {
        number,
        supplier_id: po.supplier_id,
        purchase_order_id: po.id,
        branch_id: po.branch_id,
        owner_id: user.id,
        supplier_invoice_no: body.supplierInvoiceNo.trim(),
        invoice_date: body.invoiceDate,
        due_date: body.dueDate,
        billed_total: body.billedTotal,
        subtotal,
        tax_total,
        total,
        notes: body.notes ?? null,
        created_by: user.id,
      });
      await replaceInvoiceLines(db, invoice.id, computed);
      await docEvent(db, 'supplier_invoice', invoice.id, user, 'draft', `Recorded against ${po.number}`, { supplierInvoiceNo: body.supplierInvoiceNo });
      await audit(db, user, 'create', 'supplier_invoice', invoice.id, 'success', number, { po: po.number, total });
      return invoice;
    });
  }

  @Can('supplier_invoices', 'edit')
  @Put(':id')
  update(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateInvoiceDto) {
    return tx(async (db) => {
      const invoice = await findScoped(db, user, 'supplier_invoices', 'supplier_invoices', 'edit', id, true);
      if (!['draft', 'rejected'].includes(invoice.status)) throw new ConflictException('Only draft or rejected invoices can be edited');
      if (invoice.version !== body.version) throw new ConflictException('This invoice was changed by someone else; reload and try again');
      if (body.dueDate < body.invoiceDate) throw new BadRequestException('Due date cannot be before the invoice date');
      const dup = await one(db, `SELECT number FROM supplier_invoices WHERE supplier_id = $1 AND lower(supplier_invoice_no) = lower($2) AND id <> $3`,
        [invoice.supplier_id, body.supplierInvoiceNo.trim(), id]);
      if (dup) throw new ConflictException(`Supplier invoice number ${body.supplierInvoiceNo} is already recorded as ${dup.number}`);

      const { computed, subtotal, tax_total, total } = await computeLines(db, invoice.purchase_order_id, body.lines);
      const updated = await update(db, 'supplier_invoices', id, {
        supplier_invoice_no: body.supplierInvoiceNo.trim(),
        invoice_date: body.invoiceDate,
        due_date: body.dueDate,
        billed_total: body.billedTotal,
        subtotal,
        tax_total,
        total,
        notes: body.notes ?? null,
        status: 'draft',
        match_issues: JSON.stringify([]),
        version: invoice.version + 1,
      });
      await replaceInvoiceLines(db, id, computed);
      await docEvent(db, 'supplier_invoice', id, user, 'edited', 'Invoice updated');
      await audit(db, user, 'edit', 'supplier_invoice', id, 'success', invoice.number);
      return updated;
    });
  }

  @Can('supplier_invoices', 'submit')
  @Post(':id/submit')
  submit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecideDto) {
    return tx(async (db) => {
      const invoice = await findScoped(db, user, 'supplier_invoices', 'supplier_invoices', 'submit', id, true);
      if (!['draft', 'rejected'].includes(invoice.status)) throw new ConflictException('This invoice cannot be submitted');
      if (invoice.version !== body.version) throw new ConflictException('This invoice was changed by someone else; reload and try again');
      const issues = await evaluateThreeWayMatch(db, invoice);
      const status = issues.length ? 'exception' : 'matched';
      const updated = await update(db, 'supplier_invoices', id, {
        status,
        match_issues: JSON.stringify(issues),
        submitted_by: user.id,
        submitted_at: new Date(),
        decided_by: null,
        decided_at: null,
        decision_remarks: null,
        version: invoice.version + 1,
      });
      await docEvent(db, 'supplier_invoice', id, user, status,
        issues.length ? `${issues.length} match exception(s) found` : 'Three-way match passed', { issues });
      await audit(db, user, 'submit', 'supplier_invoice', id, 'success', status, { issueCount: issues.length });
      await notifyWith(db, 'supplier_invoices', 'approve', invoice.branch_id,
        `${invoice.number} (${status === 'exception' ? 'match exception' : 'matched'}) is waiting for authorization`,
        `/purchasing/invoices/${id}`, [user.id, invoice.created_by]);
      return updated;
    });
  }

  @Can('supplier_invoices', 'approve')
  @Post(':id/authorize')
  authorize(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecideDto) {
    return tx(async (db) => {
      const invoice = await findScoped(db, user, 'supplier_invoices', 'supplier_invoices', 'approve', id, true);
      if (!['matched', 'exception'].includes(invoice.status)) throw new ConflictException('Submit the invoice for matching before authorizing');
      if (invoice.version !== body.version) throw new ConflictException('This invoice was changed by someone else; reload and try again');
      if (invoice.created_by === user.id || invoice.submitted_by === user.id) {
        await audit(db, user, 'approve', 'supplier_invoice', id, 'denied', 'Self-approval blocked');
        throw new ForbiddenException('You cannot authorize an invoice you created or submitted');
      }
      if (invoice.status === 'exception' && !body.remarks?.trim()) {
        throw new BadRequestException('Remarks are required when authorizing a match exception');
      }
      const nextStatus = invoice.status === 'exception' ? 'authorized_exception' : 'authorized';
      const updated = await update(db, 'supplier_invoices', id, {
        status: nextStatus,
        decided_by: user.id,
        decided_at: new Date(),
        decision_remarks: body.remarks?.trim() ?? null,
        version: invoice.version + 1,
      });
      await docEvent(db, 'supplier_invoice', id, user, nextStatus, body.remarks?.trim() ?? 'Authorized for payment');
      await audit(db, user, 'approve', 'supplier_invoice', id, 'success', nextStatus);
      await notifyUsers(db, [invoice.created_by, invoice.owner_id], `${invoice.number} was ${nextStatus.replace('_', ' ')}`, `/purchasing/invoices/${id}`);
      return updated;
    });
  }

  @Can('supplier_invoices', 'reject')
  @Post(':id/reject')
  reject(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelDto) {
    return tx(async (db) => {
      const invoice = await findScoped(db, user, 'supplier_invoices', 'supplier_invoices', 'reject', id, true);
      if (!['matched', 'exception'].includes(invoice.status)) throw new ConflictException('Only matched or exception invoices can be rejected');
      if (invoice.version !== body.version) throw new ConflictException('This invoice was changed by someone else; reload and try again');
      if (invoice.created_by === user.id || invoice.submitted_by === user.id) {
        await audit(db, user, 'reject', 'supplier_invoice', id, 'denied', 'Self-rejection blocked');
        throw new ForbiddenException('You cannot reject an invoice you created or submitted');
      }
      const updated = await update(db, 'supplier_invoices', id, {
        status: 'rejected',
        decided_by: user.id,
        decided_at: new Date(),
        decision_remarks: body.remarks.trim(),
        version: invoice.version + 1,
      });
      await docEvent(db, 'supplier_invoice', id, user, 'rejected', body.remarks.trim());
      await audit(db, user, 'reject', 'supplier_invoice', id, 'success', body.remarks.trim());
      await notifyUsers(db, [invoice.created_by, invoice.owner_id], `${invoice.number} was rejected: ${body.remarks.trim()}`, `/purchasing/invoices/${id}`);
      return updated;
    });
  }

  @Can('supplier_invoices', 'edit')
  @Post(':id/cancel')
  cancel(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelDto) {
    return tx(async (db) => {
      const invoice = await findScoped(db, user, 'supplier_invoices', 'supplier_invoices', 'edit', id, true);
      if (['authorized', 'authorized_exception', 'cancelled'].includes(invoice.status)) {
        throw new ConflictException('This invoice cannot be cancelled');
      }
      if (invoice.version !== body.version) throw new ConflictException('This invoice was changed by someone else; reload and try again');
      const updated = await update(db, 'supplier_invoices', id, {
        status: 'cancelled',
        decision_remarks: body.remarks.trim(),
        version: invoice.version + 1,
      });
      await docEvent(db, 'supplier_invoice', id, user, 'cancelled', body.remarks.trim());
      await audit(db, user, 'cancel', 'supplier_invoice', id, 'success', body.remarks.trim());
      return updated;
    });
  }

  @Can('supplier_invoices', 'export')
  @Get(':id/export')
  async export(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format = 'pdf') {
    const { invoice, supplier, po, lines } = await this.get(user, id);
    const report: TableReport = {
      title: 'Supplier Invoice & 3-Way Match',
      number: invoice.number,
      fields: [
        ['Supplier', `${supplier.name} (${supplier.code})`],
        ['Supplier invoice #', invoice.supplier_invoice_no],
        ['Purchase order', po.number],
        ['Invoice date', String(invoice.invoice_date).slice(0, 10)],
        ['Due date', String(invoice.due_date).slice(0, 10)],
        ['Status', invoice.status],
        ['Billed total', String(invoice.billed_total)],
      ],
      columns: [
        { key: 'sku', label: 'SKU', weight: 1 },
        { key: 'quantity', label: 'Invoiced', numeric: true, weight: 0.8 },
        { key: 'accepted_qty', label: 'Accepted', numeric: true, weight: 0.8 },
        { key: 'unit_price', label: 'Inv price', numeric: true, weight: 0.9 },
        { key: 'po_price', label: 'PO price', numeric: true, weight: 0.9 },
        { key: 'tax_amount', label: 'Tax', numeric: true, weight: 0.8 },
        { key: 'total_amount', label: 'Line total', numeric: true, weight: 1 },
      ],
      rows: lines,
      totals: { total_amount: invoice.total, tax_amount: invoice.tax_total },
      notes: (invoice.match_issues ?? []).map((i: MatchIssue) => i.message).join(' | ') || 'No match exceptions.',
    };
    const isXlsx = format === 'xlsx';
    const body = isXlsx ? await tableXlsx(report) : await tablePdf(report);
    return new StreamableFile(body, {
      type: isXlsx ? XLSX_TYPE : 'application/pdf',
      disposition: `attachment; filename="${invoice.number}.${isXlsx ? 'xlsx' : 'pdf'}"`,
    });
  }
}
