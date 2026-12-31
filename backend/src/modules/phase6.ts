/** Phase 6: CMS-01, CMS-02, EXT-01, EXT-02, EXT-03, SVC-01 & NTF-01. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get,
  NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { Can, CurrentUser, Public, SelfService, User } from '../common/access';
import { audit } from '../common/audit';
import { insert, one, pool, rows, tx, update } from '../common/db';
import { nextNumber } from '../common/numbering';
import { detectFileType, getFile, putFile, safeFilename } from '../common/storage';
import { Quantity, Text } from '../common/validation';

class CmsPageDto {
  @Text(100) slug: string;
  @IsIn(['home', 'banner', 'page', 'franchise', 'testimonial', 'promotion']) pageType: string;
  @Text(200) title: string;
  @IsOptional() @Text(400) summary?: string;
  @Text(20000) body: string;
  @IsOptional() @Text(160) seoTitle?: string;
  @IsOptional() @Text(300) seoDescription?: string;
  @IsOptional() @IsInt() @Min(0) displayOrder?: number;
}
class CmsRemarksDto {
  @IsOptional() @Text(500) remarks?: string;
}
class PortalMembershipDto {
  @IsUUID() userId: string;
  @IsIn(['customer', 'supplier', 'dealer']) portalType: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() supplierId?: string;
}
class SupportTicketDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() salesOrderId?: string;
  @IsOptional() @IsUUID() salesInvoiceId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @Quantity() affectedQty?: string;
  @IsIn(['complaint', 'warranty', 'return', 'replacement', 'billing', 'delivery', 'general']) category: string;
  @IsOptional() @IsIn(['low', 'normal', 'high', 'urgent']) priority?: string;
  @Text(200) subject: string;
  @Text(4000) description: string;
}
class SupportMessageDto {
  @Text(2000) body: string;
  @IsOptional() @IsBoolean() isInternal?: boolean;
}
class QueueNotificationDto {
  @Text(120) eventKey: string;
  @IsUUID() recipientUserId: string;
  @IsIn(['in_app', 'email', 'whatsapp']) channel: string;
  @Text(200) subject: string;
}

/** Public-facing website endpoints: ONLY published pages and explicitly approved public catalogue fields. */
@Controller('public')
export class PublicSiteController {
  @Public()
  @Get('pages')
  pages() {
    return rows(pool,
      `SELECT slug, page_type, published_title AS title, summary, published_body AS body, seo_title, seo_description, published_at
         FROM cms_pages WHERE status = 'published' ORDER BY display_order, slug`);
  }

  @Public()
  @Get('pages/:slug')
  async page(@Param('slug') slug: string) {
    const p = await one(pool,
      `SELECT slug, page_type, published_title AS title, summary, published_body AS body, seo_title, seo_description, published_at
         FROM cms_pages WHERE slug = $1 AND status = 'published'`, [slug]);
    if (!p) throw new NotFoundException('Page not found');
    return p;
  }

  @Public()
  @Get('catalogue')
  catalogue(@Query('q') q?: string) {
    return rows(pool,
      `SELECT id, sku, name, category, dimensions, size, colour, fabric, design, warranty_months, public_description
         FROM products WHERE is_active AND is_public AND ($1::text IS NULL OR name ILIKE $1 OR sku ILIKE $1)
        ORDER BY name LIMIT 100`, [q ? `%${q}%` : null]);
  }
}

/** CMS-01 & CMS-02: Draft -> Review -> Approve (maker-checker) -> Publish -> Unpublish. */
@Controller('cms')
export class CmsController {
  @Can('cms', 'view')
  @Get('pages')
  list() {
    return rows(pool, `SELECT id, slug, page_type, title, status, current_version, published_version, published_at, updated_at FROM cms_pages ORDER BY display_order, slug`);
  }

  @Can('cms', 'view')
  @Get('pages/:id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const page = await one(pool, `SELECT * FROM cms_pages WHERE id = $1`, [id]);
    if (!page) throw new NotFoundException('Page not found');
    const revisions = await rows(pool, `SELECT * FROM cms_revisions WHERE page_id = $1 ORDER BY version DESC`, [id]);
    return { ...page, revisions };
  }

  @Can('cms', 'create')
  @Post('pages')
  create(@User() user: CurrentUser, @Body() body: CmsPageDto) {
    return tx(async (db) => {
      const page = await insert(db, 'cms_pages', {
        slug: body.slug.toLowerCase().trim(), page_type: body.pageType, title: body.title, summary: body.summary ?? null,
        body: body.body, seo_title: body.seoTitle ?? null, seo_description: body.seoDescription ?? null,
        display_order: body.displayOrder ?? 0, status: 'draft', current_version: 1, created_by: user.id,
      });
      await insert(db, 'cms_revisions', {
        page_id: page.id, version: 1, title: body.title, summary: body.summary ?? null, body: body.body,
        seo_title: body.seoTitle ?? null, seo_description: body.seoDescription ?? null, status: 'draft', actor_id: user.id,
      });
      await audit(db, user, 'cms.create', 'cms_pages', page.id, 'success', page.slug);
      return page;
    });
  }

  @Can('cms', 'edit')
  @Put('pages/:id')
  edit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CmsPageDto) {
    return tx(async (db) => {
      const existing = await one(db, `SELECT * FROM cms_pages WHERE id = $1 FOR UPDATE`, [id]);
      if (!existing) throw new NotFoundException('Page not found');
      const nextVer = existing.current_version + 1;
      // Editing keeps published_title / published_body visible until a new revision is approved & published!
      const updated = await update(db, 'cms_pages', id, {
        title: body.title, summary: body.summary ?? null, body: body.body, seo_title: body.seoTitle ?? null,
        seo_description: body.seoDescription ?? null, display_order: body.displayOrder ?? existing.display_order,
        status: existing.status === 'published' ? 'published' : 'draft',
        current_version: nextVer, updated_at: new Date(),
      });
      await insert(db, 'cms_revisions', {
        page_id: id, version: nextVer, title: body.title, summary: body.summary ?? null, body: body.body,
        seo_title: body.seoTitle ?? null, seo_description: body.seoDescription ?? null, status: 'draft', actor_id: user.id,
      });
      return updated;
    });
  }

  @Can('cms', 'submit')
  @Post('pages/:id/submit')
  submit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return update(pool, 'cms_pages', id, { status: 'in_review', submitted_by: user.id, updated_at: new Date() });
  }

  @Can('cms', 'approve')
  @Post('pages/:id/approve')
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CmsRemarksDto) {
    return tx(async (db) => {
      const p = await one(db, `SELECT * FROM cms_pages WHERE id = $1 FOR UPDATE`, [id]);
      if (!p || p.status !== 'in_review') throw new ConflictException('Page must be in review');
      if (p.created_by === user.id || p.submitted_by === user.id) throw new ForbiddenException('Maker-checker: cannot approve your own content');
      return update(db, 'cms_pages', id, { status: 'approved', reviewed_by: user.id, review_remarks: body.remarks ?? null, updated_at: new Date() });
    });
  }

  @Can('cms', 'reject')
  @Post('pages/:id/return')
  returnDraft(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CmsRemarksDto) {
    return tx(async (db) => {
      const p = await one(db, `SELECT * FROM cms_pages WHERE id = $1 FOR UPDATE`, [id]);
      if (!p || p.status !== 'in_review') throw new ConflictException('Page is not in review');
      if (!body.remarks?.trim()) throw new BadRequestException('Remarks required when returning content');
      return update(db, 'cms_pages', id, { status: 'draft', reviewed_by: user.id, review_remarks: body.remarks, updated_at: new Date() });
    });
  }

  @Can('cms', 'approve')
  @Post('pages/:id/publish')
  publish(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const p = await one(db, `SELECT * FROM cms_pages WHERE id = $1 FOR UPDATE`, [id]);
      if (!p || p.status !== 'approved') throw new ConflictException('Only approved pages can be published');
      return update(db, 'cms_pages', id, {
        status: 'published', published_version: p.current_version, published_title: p.title,
        published_body: p.body, published_at: new Date(), updated_at: new Date(),
      });
    });
  }

  @Can('cms', 'approve')
  @Post('pages/:id/unpublish')
  unpublish(@Param('id', ParseUUIDPipe) id: string) {
    return update(pool, 'cms_pages', id, { status: 'unpublished', updated_at: new Date() });
  }

  @Can('cms', 'view')
  @Get('media')
  media() {
    return rows(pool, `SELECT id, title, alt_text, filename, mime_type, size_bytes, is_public, uploaded_at FROM cms_media ORDER BY uploaded_at DESC LIMIT 200`);
  }

  @Can('cms', 'create')
  @Post('media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes } }))
  async uploadMedia(
    @User() user: CurrentUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { title?: string; altText?: string; isPublic?: string },
  ) {
    if (!file) throw new BadRequestException('Choose a file to upload');
    const filename = safeFilename(file.originalname);
    const mimeType = detectFileType(filename, file.buffer);
    if (!mimeType) throw new BadRequestException('Only valid PDF, PNG, or JPEG files are allowed');
    const storageKey = `cms/${randomUUID()}-${filename}`;
    await putFile(storageKey, file.buffer, mimeType);
    const created = await insert(pool, 'cms_media', {
      title: (body.title?.trim() || filename).slice(0, 200),
      alt_text: body.altText?.trim()?.slice(0, 300) || null,
      storage_key: storageKey,
      filename,
      mime_type: mimeType,
      size_bytes: file.size,
      is_public: body.isPublic === 'true',
      uploaded_by: user.id,
    });
    await audit(pool, user, 'cms.media_upload', 'cms_media', created.id, 'success', filename);
    return created;
  }

  @Can('cms', 'view')
  @Get('media/:id/download')
  async downloadMedia(@Param('id', ParseUUIDPipe) id: string) {
    const item = await one(pool, `SELECT * FROM cms_media WHERE id = $1`, [id]);
    if (!item) throw new NotFoundException('Media item not found');
    const body = await getFile(item.storage_key);
    return new StreamableFile(body, {
      type: item.mime_type,
      disposition: `attachment; filename="${item.filename}"`,
    });
  }
}

/** Staff control over external portal memberships. */
@Controller('portals/admin')
export class PortalAdminController {
  @Can('portals', 'view')
  @Get('memberships')
  list() {
    return rows(pool,
      `SELECT pm.*, u.email, u.full_name, c.name AS customer_name, s.name AS supplier_name
         FROM portal_memberships pm
         JOIN users u ON u.id = pm.user_id
         LEFT JOIN customers c ON c.id = pm.customer_id
         LEFT JOIN suppliers s ON s.id = pm.supplier_id
        ORDER BY pm.created_at DESC`);
  }

  @Can('portals', 'create')
  @Post('memberships')
  create(@User() user: CurrentUser, @Body() body: PortalMembershipDto) {
    return insert(pool, 'portal_memberships', {
      user_id: body.userId, portal_type: body.portalType,
      customer_id: body.customerId ?? null, supplier_id: body.supplierId ?? null,
      status: 'active', invited_by: user.id,
    });
  }

  @Can('portals', 'approve')
  @Post('memberships/:id/revoke')
  revoke(@Param('id', ParseUUIDPipe) id: string) {
    return update(pool, 'portal_memberships', id, { status: 'revoked', updated_at: new Date() });
  }
}

/** EXT-01 & EXT-03: Customer / Dealer / Distributor / Franchise Portal (strictly org-scoped!). */
@Controller('portal/customer')
export class CustomerPortalController {
  private async membership(user: CurrentUser) {
    const m = await one(pool, `SELECT * FROM portal_memberships WHERE user_id = $1 AND portal_type IN ('customer','dealer') AND status = 'active' LIMIT 1`, [user.id]);
    if (!m) throw new ForbiddenException('No active customer/dealer portal membership');
    return m;
  }

  @SelfService()
  @Get('summary')
  async summary(@User() user: CurrentUser) {
    const m = await this.membership(user);
    const customer = await one(pool, `SELECT id, code, name, channel, credit_limit FROM customers WHERE id = $1`, [m.customer_id]);
    const quotations = await rows(pool, `SELECT id, number, status, total, valid_until, created_at FROM quotations WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [m.customer_id]);
    const orders = await rows(pool, `SELECT id, number, status, total, due_date, created_at FROM sales_orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [m.customer_id]);
    const invoices = await rows(pool, `SELECT id, number, invoice_type, total, paid_amount, credited_amount, (total - paid_amount - credited_amount) AS balance_due, status, due_date FROM sales_invoices WHERE customer_id = $1 AND invoice_type <> 'proforma' ORDER BY created_at DESC LIMIT 100`, [m.customer_id]);
    const receipts = await rows(pool, `SELECT id, number, payment_mode, amount, receipt_date, status FROM customer_receipts WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [m.customer_id]);
    const tickets = await rows(pool, `SELECT id, number, category, subject, status, created_at FROM support_tickets WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [m.customer_id]);
    const priceCol = customer?.channel === 'dealer' ? 'dealer_price'
      : (customer?.channel === 'wholesale' || customer?.channel === 'distributor') ? 'wholesale_price'
        : 'retail_price';
    const catalogue = await rows(pool,
      `SELECT id, sku, name, category, unit_code, ${priceCol} AS unit_price, warranty_months
         FROM products WHERE is_active ORDER BY name LIMIT 100`);
    return { portalType: m.portal_type, customer, quotations, orders, invoices, receipts, tickets, catalogue };
  }

  @SelfService()
  @Post('tickets')
  async createTicket(@User() user: CurrentUser, @Body() body: SupportTicketDto) {
    const m = await this.membership(user);
    return tx(async (db) => {
      if (body.salesOrderId) {
        const owned = await one(db, `SELECT id FROM sales_orders WHERE id = $1 AND customer_id = $2`, [body.salesOrderId, m.customer_id]);
        if (!owned) throw new ForbiddenException('Order does not belong to your organization');
      }
      return insert(db, 'support_tickets', {
        number: await nextNumber(db, 'support_ticket'), customer_id: m.customer_id,
        sales_order_id: body.salesOrderId ?? null, product_id: body.productId ?? null,
        affected_qty: body.affectedQty ?? '1', category: body.category,
        priority: body.priority ?? 'normal', subject: body.subject,
        description: body.description, created_by: user.id,
      });
    });
  }

  @SelfService()
  @Get('tickets/:id')
  async ticketDetail(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.membership(user);
    const t = await one(pool, `SELECT id, number, category, priority, subject, description, status, created_at FROM support_tickets WHERE id = $1 AND customer_id = $2`, [id, m.customer_id]);
    if (!t) throw new NotFoundException('Ticket not found');
    // Internal notes (is_internal = true) are NEVER exposed to portal users!
    const messages = await rows(pool, `SELECT id, body, created_at FROM support_messages WHERE ticket_id = $1 AND NOT is_internal ORDER BY id`, [id]);
    return { ...t, messages };
  }
}

/** EXT-02: Supplier Portal (strictly org-scoped; never exposes competing quotes!). */
@Controller('portal/supplier')
export class SupplierPortalController {
  private async membership(user: CurrentUser) {
    const m = await one(pool, `SELECT * FROM portal_memberships WHERE user_id = $1 AND portal_type = 'supplier' AND status = 'active' LIMIT 1`, [user.id]);
    if (!m) throw new ForbiddenException('No active supplier portal membership');
    return m;
  }

  @SelfService()
  @Get('summary')
  async summary(@User() user: CurrentUser) {
    const m = await this.membership(user);
    const supplier = await one(pool, `SELECT id, code, name, credit_days, lead_time_days FROM suppliers WHERE id = $1`, [m.supplier_id]);
    const rfqs = await rows(pool,
      `SELECT r.id, r.number, r.due_date, r.status, rs.status AS response_status FROM rfq_suppliers rs JOIN rfqs r ON r.id = rs.rfq_id WHERE rs.supplier_id = $1 ORDER BY r.created_at DESC`, [m.supplier_id]);
    const pos = await rows(pool, `SELECT id, number, status, total, created_at FROM purchase_orders WHERE supplier_id = $1 AND status IN ('issued','partially_received','received','closed') ORDER BY created_at DESC`, [m.supplier_id]);
    const grns = await rows(pool,
      `SELECT g.id, g.number, g.status, g.received_on AS received_date, po.number AS po_number
         FROM grns g JOIN purchase_orders po ON po.id = g.purchase_order_id
        WHERE po.supplier_id = $1 ORDER BY g.created_at DESC LIMIT 100`, [m.supplier_id]);
    const invoices = await rows(pool, `SELECT id, number, supplier_invoice_no, billed_total, status, due_date FROM supplier_invoices WHERE supplier_id = $1 ORDER BY created_at DESC`, [m.supplier_id]);
    return { supplier, rfqs, purchaseOrders: pos, grns, invoices };
  }
}

/** SVC-01: Support tickets & warranty claims (internal queue + public/private replies). */
@Controller('support')
export class SupportController {
  @Can('support', 'view')
  @Get('tickets')
  list() {
    return rows(pool, `SELECT t.*, c.name AS customer_name, o.number AS sales_order_number FROM support_tickets t LEFT JOIN customers c ON c.id = t.customer_id LEFT JOIN sales_orders o ON o.id = t.sales_order_id ORDER BY t.created_at DESC LIMIT 200`);
  }

  @Can('support', 'view')
  @Get('tickets/:id')
  async detail(@Param('id', ParseUUIDPipe) id: string) {
    const t = await one(pool, `SELECT * FROM support_tickets WHERE id = $1`, [id]);
    if (!t) throw new NotFoundException('Ticket not found');
    const messages = await rows(pool, `SELECT m.*, u.full_name AS author_name FROM support_messages m JOIN users u ON u.id = m.author_id WHERE m.ticket_id = $1 ORDER BY m.id`, [id]);
    return { ...t, messages };
  }

  @Can('support', 'create')
  @Post('tickets')
  create(@User() user: CurrentUser, @Body() body: SupportTicketDto) {
    return tx(async (db) => insert(db, 'support_tickets', {
      number: await nextNumber(db, 'support_ticket'), customer_id: body.customerId ?? null,
      sales_order_id: body.salesOrderId ?? null, sales_invoice_id: body.salesInvoiceId ?? null,
      product_id: body.productId ?? null, affected_qty: body.affectedQty ?? '1',
      category: body.category, priority: body.priority ?? 'normal', subject: body.subject,
      description: body.description, created_by: user.id,
    }));
  }

  @Can('support', 'edit')
  @Post('tickets/:id/messages')
  addMessage(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SupportMessageDto) {
    return insert(pool, 'support_messages', {
      ticket_id: id, author_id: user.id, is_internal: !!body.isInternal, body: body.body,
    });
  }

  @Can('support', 'approve')
  @Post('tickets/:id/status')
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() body: { status: string }) {
    return update(pool, 'support_tickets', id, {
      status: body.status,
      ...(body.status === 'resolved' ? { resolved_at: new Date() } : {}),
      ...(body.status === 'closed' ? { closed_at: new Date() } : {}),
    });
  }
}

/** NTF-01: Notification delivery queue & deduplicated logs. */
@Controller('notifications-admin')
export class NotificationsAdminController {
  @Can('notifications_admin', 'view')
  @Get()
  list() {
    return rows(pool, `SELECT nd.*, u.email AS recipient_email FROM notification_deliveries nd JOIN users u ON u.id = nd.recipient_user_id ORDER BY nd.created_at DESC LIMIT 200`);
  }

  @Can('notifications_admin', 'create')
  @Post('enqueue')
  async enqueue(@Body() body: QueueNotificationDto) {
    const existing = await one(pool, `SELECT * FROM notification_deliveries WHERE event_key = $1 AND recipient_user_id = $2 AND channel = $3`,
      [body.eventKey, body.recipientUserId, body.channel]);
    if (existing) return { ...existing, deduplicated: true };
    const status = body.channel === 'in_app' ? 'sent' : 'captured_local';
    return insert(pool, 'notification_deliveries', {
      event_key: body.eventKey, recipient_user_id: body.recipientUserId, channel: body.channel,
      subject: body.subject, status, attempts: 1,
    });
  }
}
