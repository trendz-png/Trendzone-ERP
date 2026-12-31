/** Phase 4: FIN-01..FIN-08 — Sales billing, credit notes, AR receipts, AP debit notes/payments,
 * double-entry accounting, expenses, bank reconciliation, costing, financial reports & integrations. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers,
  NotFoundException, Param, ParseUUIDPipe, Post, Query, StreamableFile,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsDateString, IsIn, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { nextNumber } from '../common/numbering';
import { Money, Quantity, Text } from '../common/validation';
import { mayBranch, once, orderEvent } from '../common/workflow';
import { lineAmounts } from './pricing';

const D = (v: Decimal.Value) => new Decimal(v);

async function postJournal(
  db: Db, user: CurrentUser, referenceType: string, referenceId: string | null, memo: string,
  lines: { accountCode: string; debit?: string; credit?: string; branchId?: string; partyType?: string; partyId?: string; description?: string }[],
  entryDate?: string,
) {
  let totalDebit = D(0);
  let totalCredit = D(0);
  const resolved = [];
  for (const [i, l] of lines.entries()) {
    const d = D(l.debit ?? 0);
    const c = D(l.credit ?? 0);
    if (d.lte(0) && c.lte(0)) continue;
    const acc = await one(db, `SELECT id FROM accounts WHERE code = $1`, [l.accountCode]);
    if (!acc) throw new BadRequestException(`Account ${l.accountCode} not found`);
    totalDebit = totalDebit.plus(d);
    totalCredit = totalCredit.plus(c);
    resolved.push({ line_no: i + 1, account_id: acc.id, debit: d.toFixed(2), credit: c.toFixed(2), branch_id: l.branchId ?? null, party_type: l.partyType ?? null, party_id: l.partyId ?? null, description: l.description ?? memo });
  }
  if (!totalDebit.equals(totalCredit) || totalDebit.lte(0)) {
    throw new BadRequestException(`Journal entry is unbalanced (debit ${totalDebit.toFixed(2)} != credit ${totalCredit.toFixed(2)})`);
  }
  const je = await insert(db, 'journal_entries', {
    number: await nextNumber(db, 'journal_entry'), entry_date: entryDate ?? new Date().toISOString().slice(0, 10),
    reference_type: referenceType, reference_id: referenceId, memo, total_debit: totalDebit.toFixed(2), total_credit: totalCredit.toFixed(2), created_by: user.id,
  });
  for (const line of resolved) await insert(db, 'journal_lines', { ...line, journal_entry_id: je.id });
  return je;
}

class SalesInvoiceLineDto {
  @IsUUID() salesOrderLineId: string;
  @IsOptional() @IsUUID() shipmentLineId?: string;
  @Quantity() quantity: string;
  @IsOptional() @Money() unitPrice?: string;
}
class CreateSalesInvoiceDto {
  @IsIn(['proforma', 'tax_invoice', 'exempt', 'non_gst']) invoiceType: string;
  @IsUUID() salesOrderId: string;
  @IsDateString() dueDate: string;
  @IsOptional() @Text(500) notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => SalesInvoiceLineDto) lines: SalesInvoiceLineDto[];
}
class CreateCreditNoteDto {
  @IsUUID() invoiceId: string;
  @Text(500) reason: string;
  @Money() subtotal: string;
  @Money() taxTotal: string;
}
class CreateReceiptDto {
  @IsUUID() customerId: string;
  @IsUUID() branchId: string;
  @IsIn(['cash', 'bank_transfer', 'upi', 'cheque', 'card']) paymentMode: string;
  @IsOptional() @Text(100) referenceNo?: string;
  @Money() amount: string;
  @IsOptional() @Text(500) notes?: string;
}
class AllocateReceiptDto {
  @IsUUID() salesInvoiceId: string;
  @Money() amount: string;
}
class ReverseDto {
  @Text(500) reason: string;
}
class DebitNoteDto {
  @IsUUID() supplierId: string;
  @IsOptional() @IsUUID() supplierInvoiceId?: string;
  @IsUUID() branchId: string;
  @Text(500) reason: string;
  @Money() total: string;
}
class SupplierPaymentDto {
  @IsUUID() supplierId: string;
  @IsUUID() branchId: string;
  @IsIn(['bank_transfer', 'upi', 'cheque', 'cash']) paymentMode: string;
  @IsOptional() @Text(100) referenceNo?: string;
  @Money() amount: string;
  @IsOptional() @IsUUID() supplierInvoiceId?: string;
  @IsOptional() @Text(500) notes?: string;
}
class ExpenseDto {
  @IsUUID() branchId: string;
  @IsUUID() categoryAccountId: string;
  @IsUUID() payAccountId: string;
  @IsOptional() @Text(150) vendorName?: string;
  @Money() amount: string;
  @IsOptional() @Money() taxAmount?: string;
  @IsOptional() @Text(500) notes?: string;
}
class IntegrationDto {
  @IsIn(['einvoice', 'eway_bill', 'accounting_export']) provider: string;
  @Text(60) entityType: string;
  @IsUUID() entityId: string;
}

@Controller('finance')
export class FinanceController {
  // === FIN-01: Sales Invoices & Credit Notes ===
  @Can('sales_invoices', 'view')
  @Get('sales-invoices')
  salesInvoices(@User() user: CurrentUser) {
    const params: unknown[] = [];
    const scope = scopeFilter(user, 'sales_invoices', 'view', 'i', params);
    return rows(pool,
      `SELECT i.*, o.number AS sales_order_number, c.name AS customer_name,
              (i.total - i.paid_amount - i.credited_amount) AS balance_due
         FROM sales_invoices i JOIN sales_orders o ON o.id = i.sales_order_id JOIN customers c ON c.id = i.customer_id
        WHERE ${scope} ORDER BY i.created_at DESC LIMIT 200`, params);
  }

  @Can('sales_invoices', 'view')
  @Get('sales-invoices/:id')
  async salesInvoiceDetail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const inv = await findScoped<any>(pool, user, 'sales_invoices', 'sales_invoices', 'view', id);
    const lines = await rows(pool, `SELECT * FROM sales_invoice_lines WHERE invoice_id = $1 ORDER BY line_no`, [id]);
    const allocations = await rows(pool,
      `SELECT ra.*, cr.number AS receipt_number, cr.payment_mode, cr.receipt_date FROM receipt_allocations ra
         JOIN customer_receipts cr ON cr.id = ra.receipt_id WHERE ra.sales_invoice_id = $1 ORDER BY ra.allocated_at DESC`, [id]);
    return { ...inv, balance_due: D(inv.total).minus(inv.paid_amount).minus(inv.credited_amount).toFixed(2), lines, allocations };
  }

  @Can('sales_invoices', 'create')
  @Post('sales-invoices')
  createSalesInvoice(@User() user: CurrentUser, @Body() body: CreateSalesInvoiceDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'sales_invoice:create', async (db) => {
      const order = await one(db, `SELECT * FROM sales_orders WHERE id = $1`, [body.salesOrderId]);
      if (!order || order.status !== 'approved') throw new ConflictException('Sales invoices require an approved sales order');
      if (!mayBranch(user, 'sales_invoices', 'create', order.branch_id)) throw new ForbiddenException('Outside branch scope');

      const docType = body.invoiceType === 'proforma' ? 'proforma' : 'sales_invoice';
      const number = await nextNumber(db, docType);
      const computed = [];
      let subtotal = D(0); let taxTotal = D(0); let total = D(0);
      for (const [idx, l] of body.lines.entries()) {
        const soLine = await one(db, `SELECT l.*, p.sku, p.name AS product_name FROM sales_order_lines l JOIN products p ON p.id = l.product_id WHERE l.id = $1 AND l.sales_order_id = $2`, [l.salesOrderLineId, order.id]);
        if (!soLine) throw new BadRequestException('Order line not found');
        if (body.invoiceType !== 'proforma') {
          const already = D((await one(db,
            `SELECT coalesce(sum(il.quantity),0) AS q FROM sales_invoice_lines il JOIN sales_invoices si ON si.id = il.invoice_id
              WHERE il.sales_order_line_id = $1 AND si.invoice_type <> 'proforma' AND si.status <> 'cancelled'`, [soLine.id])).q);
          if (already.plus(D(l.quantity)).gt(D(soLine.quantity))) {
            throw new BadRequestException(`Cannot invoice ${l.quantity}: only ${D(soLine.quantity).minus(already).toFixed(3)} remains invoiceable`);
          }
        }
        const rate = ['exempt', 'non_gst'].includes(body.invoiceType) ? '0' : String(soLine.tax_rate);
        const unitPrice = l.unitPrice ?? String(soLine.unit_price);
        const amounts = lineAmounts(l.quantity, unitPrice, '0', rate, order.price_mode);
        subtotal = subtotal.plus(amounts.net);
        taxTotal = taxTotal.plus(amounts.tax);
        total = total.plus(amounts.total);
        computed.push({ line_no: idx + 1, sales_order_line_id: soLine.id, shipment_line_id: l.shipmentLineId ?? null, product_id: soLine.product_id, sku: soLine.sku, description: soLine.description ?? soLine.product_name, quantity: l.quantity, unit_price: unitPrice, net_amount: amounts.net, tax_amount: amounts.tax, total_amount: amounts.total });
      }

      const isPosted = body.invoiceType !== 'proforma';
      const inv = await insert(db, 'sales_invoices', {
        number, invoice_type: body.invoiceType, sales_order_id: order.id, customer_id: order.customer_id,
        branch_id: order.branch_id, owner_id: user.id, due_date: body.dueDate, price_mode: order.price_mode,
        subtotal: subtotal.toFixed(2), tax_total: taxTotal.toFixed(2), total: total.toFixed(2),
        status: isPosted ? 'issued' : 'draft', notes: body.notes ?? null, created_by: user.id,
        issued_by: isPosted ? user.id : null, issued_at: isPosted ? new Date() : null,
      });
      for (const line of computed) await insert(db, 'sales_invoice_lines', { ...line, invoice_id: inv.id });

      if (isPosted && total.gt(0)) {
        const je = await postJournal(db, user, 'sales_invoice', inv.id, `Sales invoice ${number}`, [
          { accountCode: '1200', debit: total.toFixed(2), branchId: order.branch_id, partyType: 'customer', partyId: order.customer_id },
          { accountCode: '4000', credit: subtotal.toFixed(2), branchId: order.branch_id },
          ...(taxTotal.gt(0) ? [{ accountCode: '2200', credit: taxTotal.toFixed(2), branchId: order.branch_id }] : []),
        ]);
        await db.query(`UPDATE sales_invoices SET journal_entry_id = $2 WHERE id = $1`, [inv.id, je.id]);
        await orderEvent(db, user, order.id, 'Finance', 'Invoiced', `${number} for ${total.toFixed(2)}`, 'sales_invoice', inv.id);
      }
      await audit(db, user, 'sales_invoices.create', 'sales_invoices', inv.id, 'success', number, { total: total.toFixed(2) });
      return inv;
    });
  }

  @Can('credit_notes', 'create')
  @Post('credit-notes')
  createCreditNote(@User() user: CurrentUser, @Body() body: CreateCreditNoteDto) {
    return tx(async (db) => {
      const inv = await one(db, `SELECT * FROM sales_invoices WHERE id = $1 FOR UPDATE`, [body.invoiceId]);
      if (!inv || inv.invoice_type === 'proforma') throw new ConflictException('Credit notes apply only to posted invoices');
      const total = D(body.subtotal).plus(body.taxTotal);
      if (D(inv.credited_amount).plus(total).gt(D(inv.total))) throw new BadRequestException('Credit note exceeds remaining invoice value');
      const number = await nextNumber(db, 'credit_note');
      const cn = await insert(db, 'credit_notes', {
        number, invoice_id: inv.id, sales_order_id: inv.sales_order_id, customer_id: inv.customer_id,
        branch_id: inv.branch_id, owner_id: user.id, reason: body.reason, subtotal: body.subtotal,
        tax_total: body.taxTotal, total: total.toFixed(2), status: 'issued', created_by: user.id, issued_by: user.id, issued_at: new Date(),
      });
      const je = await postJournal(db, user, 'credit_note', cn.id, `Credit note ${number}`, [
        { accountCode: '4000', debit: D(body.subtotal).toFixed(2), branchId: inv.branch_id },
        ...(D(body.taxTotal).gt(0) ? [{ accountCode: '2200', debit: D(body.taxTotal).toFixed(2), branchId: inv.branch_id }] : []),
        { accountCode: '1200', credit: total.toFixed(2), branchId: inv.branch_id, partyType: 'customer', partyId: inv.customer_id },
      ]);
      await db.query(`UPDATE credit_notes SET journal_entry_id = $2 WHERE id = $1`, [cn.id, je.id]);
      await db.query(`UPDATE sales_invoices SET credited_amount = credited_amount + $2 WHERE id = $1`, [inv.id, total.toFixed(2)]);
      return cn;
    });
  }

  @Can('credit_notes', 'view')
  @Get('credit-notes')
  creditNotes() {
    return rows(pool, `SELECT cn.*, i.number AS invoice_number, c.name AS customer_name FROM credit_notes cn JOIN sales_invoices i ON i.id = cn.invoice_id JOIN customers c ON c.id = cn.customer_id ORDER BY cn.created_at DESC LIMIT 200`);
  }

  // === FIN-03: Customer Receipts & Allocations ===
  @Can('receipts_ar', 'view')
  @Get('receipts')
  receipts() {
    return rows(pool, `SELECT r.*, c.name AS customer_name FROM customer_receipts r JOIN customers c ON c.id = r.customer_id ORDER BY r.created_at DESC LIMIT 200`);
  }

  @Can('receipts_ar', 'create')
  @Post('receipts')
  createReceipt(@User() user: CurrentUser, @Body() body: CreateReceiptDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, 'receipt:create', async (db) => {
      if (!mayBranch(user, 'receipts_ar', 'create', body.branchId)) throw new ForbiddenException('Outside branch scope');
      const number = await nextNumber(db, 'customer_receipt');
      const rct = await insert(db, 'customer_receipts', {
        number, customer_id: body.customerId, branch_id: body.branchId, owner_id: user.id,
        payment_mode: body.paymentMode, reference_no: body.referenceNo ?? null, amount: body.amount,
        allocated_amount: '0', unapplied_amount: body.amount, status: 'posted', notes: body.notes ?? null, created_by: user.id,
      });
      const cashCode = body.paymentMode === 'cash' ? '1000' : '1100';
      const je = await postJournal(db, user, 'customer_receipt', rct.id, `Receipt ${number}`, [
        { accountCode: cashCode, debit: D(body.amount).toFixed(2), branchId: body.branchId },
        { accountCode: '2100', credit: D(body.amount).toFixed(2), branchId: body.branchId, partyType: 'customer', partyId: body.customerId },
      ]);
      await db.query(`UPDATE customer_receipts SET journal_entry_id = $2 WHERE id = $1`, [rct.id, je.id]);
      return rct;
    });
  }

  @Can('receipts_ar', 'edit')
  @Post('receipts/:id/allocate')
  allocateReceipt(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: AllocateReceiptDto) {
    return tx(async (db) => {
      const rct = await one(db, `SELECT * FROM customer_receipts WHERE id = $1 FOR UPDATE`, [id]);
      const inv = await one(db, `SELECT * FROM sales_invoices WHERE id = $1 FOR UPDATE`, [body.salesInvoiceId]);
      if (!rct || rct.status !== 'posted' || !inv || inv.invoice_type === 'proforma') throw new BadRequestException('Invalid receipt or invoice');
      if (rct.customer_id !== inv.customer_id) throw new BadRequestException('Receipt and invoice belong to different customers');
      const amt = D(body.amount);
      if (amt.gt(D(rct.unapplied_amount))) throw new BadRequestException(`Only ${rct.unapplied_amount} unapplied on receipt`);
      const invDue = D(inv.total).minus(inv.paid_amount).minus(inv.credited_amount);
      if (amt.gt(invDue)) throw new BadRequestException(`Only ${invDue.toFixed(2)} remains due on ${inv.number}`);

      const alloc = await insert(db, 'receipt_allocations', { receipt_id: id, sales_invoice_id: inv.id, amount: amt.toFixed(2), allocated_by: user.id });
      await db.query(`UPDATE customer_receipts SET allocated_amount = allocated_amount + $2, unapplied_amount = unapplied_amount - $2 WHERE id = $1`, [id, amt.toFixed(2)]);
      const newPaid = D(inv.paid_amount).plus(amt);
      const nextStatus = newPaid.plus(inv.credited_amount).gte(D(inv.total)) ? 'paid' : 'partially_paid';
      await db.query(`UPDATE sales_invoices SET paid_amount = $2, status = $3 WHERE id = $1`, [inv.id, newPaid.toFixed(2), nextStatus]);

      await postJournal(db, user, 'receipt_allocation', alloc.id, `Allocate ${rct.number} to ${inv.number}`, [
        { accountCode: '2100', debit: amt.toFixed(2), branchId: inv.branch_id, partyType: 'customer', partyId: inv.customer_id },
        { accountCode: '1200', credit: amt.toFixed(2), branchId: inv.branch_id, partyType: 'customer', partyId: inv.customer_id },
      ]);
      await orderEvent(db, user, inv.sales_order_id, 'Finance', nextStatus === 'paid' ? 'Invoice settled' : 'Partial payment',
        `${rct.number} allocated ${amt.toFixed(2)} to ${inv.number}`, 'customer_receipt', id);
      return alloc;
    });
  }

  @Can('receipts_ar', 'approve')
  @Post('receipts/:id/reverse')
  reverseReceipt(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReverseDto) {
    return tx(async (db) => {
      const rct = await one(db, `SELECT * FROM customer_receipts WHERE id = $1 FOR UPDATE`, [id]);
      if (!rct || rct.status !== 'posted') throw new ConflictException('Receipt cannot be reversed');
      if (D(rct.allocated_amount).gt(0)) throw new ConflictException('Reverse invoice allocations before reversing the receipt');
      await update(db, 'customer_receipts', id, { status: 'reversed', reversed_by: user.id, reversed_at: new Date(), reversal_reason: body.reason });
      const cashCode = rct.payment_mode === 'cash' ? '1000' : '1100';
      await postJournal(db, user, 'customer_receipt_reversal', id, `Reversal of ${rct.number}: ${body.reason}`, [
        { accountCode: '2100', debit: D(rct.amount).toFixed(2), branchId: rct.branch_id },
        { accountCode: cashCode, credit: D(rct.amount).toFixed(2), branchId: rct.branch_id },
      ]);
      return { ok: true };
    });
  }

  // === FIN-04: Supplier Debit Notes & Payments ===
  @Can('payables', 'view')
  @Get('payables')
  payables() {
    return rows(pool,
      `SELECT si.*, s.name AS supplier_name, po.number AS po_number,
              coalesce((SELECT sum(spa.amount) FROM supplier_payment_allocations spa JOIN supplier_payments sp ON sp.id = spa.payment_id
                         WHERE spa.supplier_invoice_id = si.id AND sp.status IN ('approved','paid')), 0) AS paid_amount
         FROM supplier_invoices si JOIN suppliers s ON s.id = si.supplier_id JOIN purchase_orders po ON po.id = si.purchase_order_id
        WHERE si.status IN ('authorized','authorized_exception') ORDER BY si.due_date LIMIT 200`);
  }

  @Can('payables', 'view')
  @Get('debit-notes')
  debitNotes() {
    return rows(pool, `SELECT dn.*, s.name AS supplier_name FROM debit_notes dn JOIN suppliers s ON s.id = dn.supplier_id ORDER BY dn.created_at DESC LIMIT 200`);
  }

  @Can('payables', 'create')
  @Post('debit-notes')
  createDebitNote(@User() user: CurrentUser, @Body() body: DebitNoteDto) {
    return tx(async (db) => insert(db, 'debit_notes', {
      number: await nextNumber(db, 'debit_note'), supplier_id: body.supplierId, supplier_invoice_id: body.supplierInvoiceId ?? null,
      branch_id: body.branchId, owner_id: user.id, reason: body.reason, total: body.total, created_by: user.id,
    }));
  }

  @Can('payables', 'approve')
  @Post('debit-notes/:id/approve')
  approveDebitNote(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const dn = await one(db, `SELECT * FROM debit_notes WHERE id = $1 FOR UPDATE`, [id]);
      if (!dn || dn.status !== 'draft') throw new ConflictException('Cannot approve debit note');
      if (dn.created_by === user.id) throw new ForbiddenException('Maker-checker: cannot approve your own debit note');
      const je = await postJournal(db, user, 'debit_note', id, `Debit note ${dn.number}`, [
        { accountCode: '2000', debit: D(dn.total).toFixed(2), branchId: dn.branch_id, partyType: 'supplier', partyId: dn.supplier_id },
        { accountCode: '1300', credit: D(dn.total).toFixed(2), branchId: dn.branch_id },
      ]);
      return update(db, 'debit_notes', id, { status: 'approved', approved_by: user.id, approved_at: new Date(), journal_entry_id: je.id });
    });
  }

  @Can('payables', 'view')
  @Get('supplier-payments')
  supplierPayments() {
    return rows(pool, `SELECT sp.*, s.name AS supplier_name FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id ORDER BY sp.created_at DESC LIMIT 200`);
  }

  @Can('payables', 'create')
  @Post('supplier-payments')
  createSupplierPayment(@User() user: CurrentUser, @Body() body: SupplierPaymentDto) {
    return tx(async (db) => {
      const sp = await insert(db, 'supplier_payments', {
        number: await nextNumber(db, 'supplier_payment'), supplier_id: body.supplierId, branch_id: body.branchId,
        owner_id: user.id, payment_mode: body.paymentMode, reference_no: body.referenceNo ?? null,
        amount: body.amount, notes: body.notes ?? null, created_by: user.id,
      });
      if (body.supplierInvoiceId) {
        await insert(db, 'supplier_payment_allocations', { payment_id: sp.id, supplier_invoice_id: body.supplierInvoiceId, amount: body.amount });
        await db.query(`UPDATE supplier_payments SET allocated_amount = $2 WHERE id = $1`, [sp.id, body.amount]);
      }
      return sp;
    });
  }

  @Can('payables', 'approve')
  @Post('supplier-payments/:id/approve')
  approveSupplierPayment(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const sp = await one(db, `SELECT * FROM supplier_payments WHERE id = $1 FOR UPDATE`, [id]);
      if (!sp || sp.status !== 'pending_approval') throw new ConflictException('Payment is not pending approval');
      if (sp.created_by === user.id) throw new ForbiddenException('Maker-checker: cannot approve your own payment');
      const cashCode = sp.payment_mode === 'cash' ? '1000' : '1100';
      const je = await postJournal(db, user, 'supplier_payment', id, `Supplier payment ${sp.number}`, [
        { accountCode: '2000', debit: D(sp.amount).toFixed(2), branchId: sp.branch_id, partyType: 'supplier', partyId: sp.supplier_id },
        { accountCode: cashCode, credit: D(sp.amount).toFixed(2), branchId: sp.branch_id },
      ]);
      return update(db, 'supplier_payments', id, { status: 'paid', approved_by: user.id, approved_at: new Date(), journal_entry_id: je.id });
    });
  }

  // === FIN-05: Chart of Accounts, Journals, Expenses & Bank Rec ===
  @Can('accounting', 'view')
  @Get('accounts')
  accounts() {
    return rows(pool, `SELECT * FROM accounts ORDER BY code`);
  }

  @Can('accounting', 'view')
  @Get('journals')
  journals() {
    return rows(pool, `SELECT * FROM journal_entries ORDER BY created_at DESC LIMIT 200`);
  }

  @Can('accounting', 'create')
  @Post('expenses')
  createExpense(@User() user: CurrentUser, @Body() body: ExpenseDto) {
    return tx(async (db) => {
      const total = D(body.amount).plus(body.taxAmount ?? 0);
      const exp = await insert(db, 'expenses', {
        number: await nextNumber(db, 'expense'), branch_id: body.branchId, owner_id: user.id,
        category_account_id: body.categoryAccountId, pay_account_id: body.payAccountId,
        vendor_name: body.vendorName ?? null, amount: body.amount, tax_amount: body.taxAmount ?? '0',
        total: total.toFixed(2), notes: body.notes ?? null, status: 'paid', created_by: user.id, approved_by: user.id,
      });
      const cat = await one(db, `SELECT code FROM accounts WHERE id = $1`, [body.categoryAccountId]);
      const pay = await one(db, `SELECT code FROM accounts WHERE id = $1`, [body.payAccountId]);
      if (cat && pay) {
        const je = await postJournal(db, user, 'expense', exp.id, `Expense ${exp.number}`, [
          { accountCode: cat.code, debit: total.toFixed(2), branchId: body.branchId },
          { accountCode: pay.code, credit: total.toFixed(2), branchId: body.branchId },
        ]);
        await db.query(`UPDATE expenses SET journal_entry_id = $2 WHERE id = $1`, [exp.id, je.id]);
      }
      return exp;
    });
  }

  @Can('accounting', 'view')
  @Get('expenses')
  expenses() {
    return rows(pool, `SELECT e.*, a.name AS category_name FROM expenses e JOIN accounts a ON a.id = e.category_account_id ORDER BY e.created_at DESC LIMIT 200`);
  }

  // === FIN-06 & FIN-07: Reports (Trial Balance, P&L, Balance Sheet, AR/AP Aging, Order Profitability) ===
  @Can('reports_fin', 'view')
  @Get('reports/trial-balance')
  trialBalance() {
    return rows(pool,
      `SELECT a.code, a.name, a.account_type,
              coalesce(sum(jl.debit), 0) AS debit,
              coalesce(sum(jl.credit), 0) AS credit,
              coalesce(sum(jl.debit) - sum(jl.credit), 0) AS balance
         FROM accounts a LEFT JOIN journal_lines jl ON jl.account_id = a.id
        GROUP BY a.id, a.code, a.name, a.account_type ORDER BY a.code`);
  }

  @Can('reports_fin', 'view')
  @Get('reports/summary')
  async summary() {
    const tb = await this.trialBalance();
    const sumType = (type: string, side: 'debit' | 'credit') =>
      tb.filter((r: any) => r.account_type === type).reduce((s: Decimal, r: any) => s.plus(side === 'credit' ? D(r.credit).minus(r.debit) : D(r.debit).minus(r.credit)), D(0));
    const revenue = sumType('income', 'credit');
    const expenses = sumType('expense', 'debit');
    const assets = sumType('asset', 'debit');
    const liabilities = sumType('liability', 'credit');
    const ar = await one(pool, `SELECT coalesce(sum(total - paid_amount - credited_amount), 0) AS outstanding FROM sales_invoices WHERE invoice_type <> 'proforma' AND status <> 'cancelled'`);
    const ap = await one(pool, `SELECT coalesce(sum(billed_total), 0) AS total FROM supplier_invoices WHERE status IN ('authorized','authorized_exception')`);
    return {
      revenue: revenue.toFixed(2),
      expenses: expenses.toFixed(2),
      netProfit: revenue.minus(expenses).toFixed(2),
      assets: assets.toFixed(2),
      liabilities: liabilities.toFixed(2),
      receivablesOutstanding: String(ar.outstanding),
      payablesAuthorized: String(ap.total),
      trialBalance: tb,
    };
  }

  @Can('reports_fin', 'export')
  @Get('reports/trial-balance/export')
  async exportTrialBalance(@Query('format') format = 'xlsx') {
    const data = await this.trialBalance();
    const report: TableReport = {
      title: 'Trial Balance',
      columns: [
        { key: 'code', label: 'Code' }, { key: 'name', label: 'Account', weight: 2 },
        { key: 'account_type', label: 'Type' }, { key: 'debit', label: 'Debit', numeric: true },
        { key: 'credit', label: 'Credit', numeric: true }, { key: 'balance', label: 'Balance', numeric: true },
      ],
      rows: data,
      totals: {
        debit: data.reduce((s: Decimal, r: any) => s.plus(r.debit), D(0)).toFixed(2),
        credit: data.reduce((s: Decimal, r: any) => s.plus(r.credit), D(0)).toFixed(2),
      },
    };
    const isXlsx = format === 'xlsx';
    const body = isXlsx ? await tableXlsx(report) : await tablePdf(report);
    return new StreamableFile(body, { type: isXlsx ? XLSX_TYPE : 'application/pdf', disposition: `attachment; filename="trial-balance.${isXlsx ? 'xlsx' : 'pdf'}"` });
  }

  // === FIN-08: Integration Log Queue (Prepared / Sandbox Only — No Live Gov Calls) ===
  @Can('integrations', 'view')
  @Get('integrations')
  integrations() {
    return rows(pool, `SELECT * FROM integration_logs ORDER BY created_at DESC LIMIT 100`);
  }

  @Can('integrations', 'create')
  @Post('integrations')
  prepareIntegration(@User() user: CurrentUser, @Body() body: IntegrationDto) {
    return tx(async (db) => insert(db, 'integration_logs', {
      provider: body.provider, entity_type: body.entityType, entity_id: body.entityId,
      status: 'prepared', payload: JSON.stringify({ note: 'Prepared locally; external provider credentials not configured' }), created_by: user.id,
    }));
  }

  @Can('integrations', 'view')
  @Get('invoices/:id/einvoice-payload')
  async einvoicePayload(@Param('id', ParseUUIDPipe) id: string) {
    const inv = await one(pool,
      `SELECT i.*, c.name AS customer_name, c.gstin AS customer_gstin
         FROM sales_invoices i LEFT JOIN customers c ON c.id = i.customer_id
        WHERE i.id = $1`, [id]);
    if (!inv) throw new NotFoundException('Invoice not found');
    const lines = await rows(pool, `SELECT * FROM sales_invoice_lines WHERE invoice_id = $1 ORDER BY line_no`, [id]);
    return {
      schemaVersion: '1.1',
      mode: 'readiness_export_only',
      note: 'Do not submit live without validated GST/IRP credentials.',
      docDtls: { typ: inv.invoice_type === 'credit_note' ? 'CRN' : 'INV', no: inv.number, dt: inv.invoice_date },
      buyerDtls: { name: inv.customer_name, gstin: inv.customer_gstin ?? null },
      itemList: lines.map((l: any) => ({
        slNo: String(l.line_no), hsnCd: l.hsn_code ?? null, qty: l.quantity, unitPrice: l.unit_price,
        totAmt: l.net_amount,
        gstRt: Number(l.igst_rate || 0) > 0 ? l.igst_rate : String(Number(l.cgst_rate || 0) + Number(l.sgst_rate || 0)),
      })),
      valDtls: { totInvVal: inv.total, taxableAmt: inv.subtotal ?? null, taxAmt: inv.tax_total ?? null },
    };
  }

  @Can('reports_fin', 'export')
  @Get('reports/export-accounting')
  async exportAccounting() {
    const entries = await rows(pool,
      `SELECT je.number AS entry_no, je.entry_date, je.reference_type AS source_type, je.memo AS narration,
              a.code AS account_code, a.name AS account_name, jl.debit, jl.credit
         FROM journal_entries je
         JOIN journal_lines jl ON jl.journal_entry_id = je.id
         JOIN accounts a ON a.id = jl.account_id
        ORDER BY je.created_at DESC, a.code LIMIT 5000`);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Entry #', 'Date', 'Source', 'Narration', 'Account Code', 'Account Name', 'Debit', 'Credit'].join(',');
    const body = [header, ...entries.map((r: any) => [r.entry_no, r.entry_date, r.source_type, r.narration, r.account_code, r.account_name, r.debit, r.credit].map(esc).join(','))].join('\n');
    return new StreamableFile(Buffer.from(body, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="accounting-journal-export.csv"',
    });
  }
}
