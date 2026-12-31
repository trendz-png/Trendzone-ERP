import {
  BadRequestException, Body, ConflictException, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile,
} from '@nestjs/common';
import { IsIn, IsInt, IsOptional, IsUUID, Min } from 'class-validator';
import { allows, Can, CurrentUser, findScoped, scopeFilter, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { documentXlsx, PrintableDocument, toPdf, XLSX_TYPE } from '../common/exports';
import { nextNumber } from '../common/numbering';
import { DateOnly, Text } from '../common/validation';
import { insertLines, LinesDto, priceLines, replaceLines, totals } from './pricing';

class QuotationTerms extends LinesDto {
  @DateOnly() validUntil: string;
  @IsIn(['exclusive', 'inclusive']) priceMode: 'exclusive' | 'inclusive';
  @IsOptional() @Text(2000) terms?: string;
}
class QuotationDto extends QuotationTerms {
  @IsUUID() customerId: string;
  @IsOptional() @IsUUID() leadId?: string;
}
class QuotationUpdateDto extends QuotationTerms {
  @IsInt() @Min(1) revision: number;
}
class QuotationStatusDto {
  @IsIn(['sent', 'accepted', 'rejected']) status: 'sent' | 'accepted' | 'rejected';
}

const TRANSITIONS: Record<string, string[]> = { draft: ['sent'], sent: ['accepted', 'rejected'] };
const EDITABLE = ['draft', 'sent', 'rejected'];

const linesOf = (db: Db, id: string) =>
  rows(db, `SELECT l.*, p.sku FROM quotation_lines l JOIN products p ON p.id = l.product_id WHERE quotation_id = $1 ORDER BY line_no`, [id]);

@Controller('quotations')
export class QuotationsController {
  @Can('quotations', 'view')
  @Get()
  list(@User() user: CurrentUser) {
    const params: unknown[] = [];
    return rows(pool,
      `SELECT q.*, c.name AS customer_name FROM quotations q JOIN customers c ON c.id = q.customer_id
        WHERE ${scopeFilter(user, 'quotations', 'view', 'q', params)} ORDER BY q.created_at DESC`, params);
  }

  @Can('quotations', 'view')
  @Get(':id')
  async detail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const quotation = await findScoped<any>(pool, user, 'quotations', 'quotations', 'view', id);
    return {
      ...quotation,
      customer: await one(pool, `SELECT id, code, name, gstin, shipping_address, billing_address, credit_days FROM customers WHERE id = $1`, [quotation.customer_id]),
      lines: await linesOf(pool, id),
      order: await one(pool, `SELECT id, number FROM sales_orders WHERE quotation_id = $1`, [id]),
      revisions: await rows(pool,
        `SELECT r.revision, r.snapshot, r.saved_at, u.full_name AS saved_by FROM quotation_revisions r JOIN users u ON u.id = r.saved_by
          WHERE quotation_id = $1 ORDER BY revision DESC`, [id]),
      canEdit: allows(user, 'quotations', 'edit', quotation),
      canRevise: allows(user, 'quotations', 'edit', quotation) && EDITABLE.includes(quotation.status),
      canExport: allows(user, 'quotations', 'export', quotation),
    };
  }

  @Can('quotations', 'export')
  @Get(':id/export')
  async export(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query('format') format: string) {
    if (!['pdf', 'xlsx'].includes(format)) throw new BadRequestException('format must be pdf or xlsx');
    const quotation = await findScoped<any>(pool, user, 'quotations', 'quotations', 'export', id);
    const customer = await one(pool, `SELECT name, gstin, billing_address FROM customers WHERE id = $1`, [quotation.customer_id]);
    const document: PrintableDocument = {
      title: 'Quotation',
      number: quotation.number,
      fields: [
        ['Customer', customer.name],
        ...(customer.gstin ? [['Customer GSTIN', customer.gstin] as [string, string]] : []),
        ...(customer.billing_address ? [['Billing address', customer.billing_address] as [string, string]] : []),
        ['Revision', String(quotation.revision)],
        ['Status', quotation.status],
        ['Valid until', quotation.valid_until],
      ],
      lines: await linesOf(pool, id),
      totals: quotation,
      priceMode: quotation.price_mode,
      notes: quotation.terms,
    };
    const file = await (format === 'pdf' ? toPdf(document) : documentXlsx(document));
    await audit(pool, user, 'quotations.export', 'quotations', id, 'success', null, { format, revision: quotation.revision });
    return new StreamableFile(file, {
      type: format === 'pdf' ? 'application/pdf' : XLSX_TYPE,
      disposition: `attachment; filename="${quotation.number}-r${quotation.revision}.${format}"`,
    });
  }

  @Can('quotations', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: QuotationDto) {
    return tx(async (db) => {
      const customer = await findScoped<any>(db, user, 'customers', 'customers', 'view', body.customerId);
      if (!allows(user, 'quotations', 'create', customer)) throw new BadRequestException('You cannot quote for this customer');
      const lines = await priceLines(db, customer.channel, body.priceMode, body.lines);
      const quotation = await insert(db, 'quotations', {
        number: await nextNumber(db, 'quotation'), customer_id: customer.id, branch_id: customer.branch_id,
        owner_id: customer.owner_id, channel: customer.channel, valid_until: body.validUntil, terms: body.terms,
        price_mode: body.priceMode, ...totals(lines), created_by: user.id,
      });
      await insertLines(db, 'quotation_lines', 'quotation_id', quotation.id, lines);
      if (body.leadId) {
        const lead = await findScoped<any>(db, user, 'leads', 'leads', 'edit', body.leadId, true);
        if (lead.customer_id !== customer.id) throw new BadRequestException('The lead belongs to a different customer');
      }
      await audit(db, user, 'quotations.create', 'quotations', quotation.id, 'success', null, { leadId: body.leadId });
      return quotation;
    });
  }

  /** The previous revision is kept. An accepted or converted quotation can no longer change. */
  @Can('quotations', 'edit')
  @Put(':id')
  edit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: QuotationUpdateDto) {
    return tx(async (db) => {
      const quotation = await findScoped<any>(db, user, 'quotations', 'quotations', 'edit', id, true);
      if (quotation.revision !== body.revision) throw new ConflictException('This quotation changed since you opened it. Reload and try again.');
      if (!EDITABLE.includes(quotation.status)) throw new BadRequestException(`A ${quotation.status} quotation cannot be edited`);
      const current = await linesOf(db, id);
      const lines = await priceLines(db, quotation.channel, body.priceMode, body.lines, current);
      await insert(db, 'quotation_revisions', {
        quotation_id: id, revision: quotation.revision, snapshot: { ...quotation, lines: current }, saved_by: user.id,
      });
      await replaceLines(db, 'quotation_lines', 'quotation_id', id, lines);
      await update(db, 'quotations', id, {
        ...totals(lines), valid_until: body.validUntil, terms: body.terms ?? null, price_mode: body.priceMode,
        status: 'draft', revision: quotation.revision + 1,
      });
      await audit(db, user, 'quotations.edit', 'quotations', id, 'success', null, { fromRevision: quotation.revision });
      return { ok: true, revision: quotation.revision + 1 };
    });
  }

  @Can('quotations', 'edit')
  @Post(':id/status')
  setStatus(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: QuotationStatusDto) {
    return tx(async (db) => {
      const quotation = await findScoped<any>(db, user, 'quotations', 'quotations', 'edit', id, true);
      if (!TRANSITIONS[quotation.status]?.includes(body.status)) {
        throw new BadRequestException(`A ${quotation.status} quotation cannot be marked ${body.status}`);
      }
      const saved = await update(db, 'quotations', id, { status: body.status });
      await audit(db, user, `quotations.${body.status}`, 'quotations', id);
      return saved;
    });
  }
}
