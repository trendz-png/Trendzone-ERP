import { Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CurrentUser, Public, scopeFilter, SelfService, User } from '../common/access';
import { pool, rows } from '../common/db';

@Controller()
export class WorkspaceController {
  @Public()
  @Get('health')
  async health() {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  }

  /** Every figure is computed from stored records within the caller's scope. */
  @SelfService()
  @Get('dashboard')
  async dashboard(@User() user: CurrentUser) {
    if (user.mfaSetupRequired || user.mustChangePassword) return {};
    const scoped = async (module: string, sql: (where: string) => string) => {
      if (!user.permissions[`${module}:view`]) return undefined;
      const params: unknown[] = [];
      return rows(pool, sql(scopeFilter(user, module, 'view', 't', params)), params);
    };
    return {
      ordersByStatus: await scoped('sales_orders', (w) => `SELECT status AS label, count(*)::int AS count, sum(total) AS value FROM sales_orders t WHERE ${w} GROUP BY status ORDER BY status`),
      approvedByChannel: await scoped('sales_orders', (w) => `SELECT channel AS label, count(*)::int AS count, sum(total) AS value FROM sales_orders t WHERE status = 'approved' AND ${w} GROUP BY channel ORDER BY channel`),
      quotationsByStatus: await scoped('quotations', (w) => `SELECT status AS label, count(*)::int AS count, sum(total) AS value FROM quotations t WHERE ${w} GROUP BY status ORDER BY status`),
      leadsByStatus: await scoped('leads', (w) => `SELECT status AS label, count(*)::int AS count FROM leads t WHERE ${w} GROUP BY status ORDER BY status`),
      purchaseOrdersByStatus: await scoped('purchase_orders', (w) => `SELECT status AS label, count(*)::int AS count, sum(total) AS value FROM purchase_orders t WHERE ${w} GROUP BY status ORDER BY status`),
      requisitionsByStatus: await scoped('requisitions', (w) => `SELECT status AS label, count(*)::int AS count FROM purchase_requisitions t WHERE ${w} GROUP BY status ORDER BY status`),
      invoicesByStatus: await scoped('supplier_invoices', (w) => `SELECT status AS label, count(*)::int AS count, sum(total) AS value FROM supplier_invoices t WHERE ${w} GROUP BY status ORDER BY status`),
      stockSummary: await scoped('stock', (w) => `SELECT sb.stock_status AS label, coalesce(sum(sb.quantity),0) AS quantity, coalesce(sum(sb.value),0) AS value
        FROM stock_balances sb JOIN warehouses t ON t.id = sb.warehouse_id WHERE ${w} GROUP BY sb.stock_status ORDER BY sb.stock_status`),
      pendingInspections: await scoped('inspections', (w) => `SELECT count(*)::int AS count FROM grn_lines gl JOIN grns t ON t.id = gl.grn_id
        WHERE t.status = 'posted' AND gl.quantity - gl.accepted_qty - gl.rejected_qty > 0 AND ${w}`),
      reorderAlerts: await scoped('stock', (w) => `SELECT count(*)::int AS count FROM reorder_levels rl JOIN warehouses t ON t.id = rl.warehouse_id
        WHERE ${w} AND coalesce((SELECT sum(sb.quantity) FROM stock_balances sb WHERE sb.product_id = rl.product_id AND sb.warehouse_id = rl.warehouse_id AND sb.stock_status = 'available'),0)
          - coalesce((SELECT sum(sr.quantity - sr.issued_qty - sr.released_qty) FROM stock_reservations sr WHERE sr.product_id = rl.product_id AND sr.warehouse_id = rl.warehouse_id AND sr.status = 'active'),0) < rl.min_qty`),
      workOrdersByStatus: await scoped('work_orders', (w) => `SELECT status AS label, count(*)::int AS count, coalesce(sum(target_qty),0) AS quantity FROM work_orders t WHERE ${w} GROUP BY status ORDER BY status`),
      pendingFinalQc: await scoped('final_qc', (w) => `SELECT count(*)::int AS count FROM work_orders t WHERE t.status = 'qc_pending' AND ${w}`),
    };
  }

  @SelfService()
  @Get('search')
  async search(@User() user: CurrentUser, @Query('q') q = '') {
    if (q.trim().length < 2 || user.mfaSetupRequired || user.mustChangePassword) return [];
    const sources: [string, string, string, string, string, string, boolean?][] = [
      ['customers', 'customers', 'Customer', 'code', 'name', '/customers'],
      ['leads', 'leads', 'Lead', 'number', 'name', '/leads'],
      ['quotations', 'quotations', 'Quotation', 'number', `''`, '/quotations'],
      ['sales_orders', 'sales_orders', 'Sales order', 'number', `coalesce(customer_po_number,'')`, '/orders'],
      ['suppliers', 'suppliers', 'Supplier', 'code', 'name', '/suppliers', true],
      ['purchase_requisitions', 'requisitions', 'Requisition', 'number', 'status', '/purchasing/requisitions'],
      ['rfqs', 'rfqs', 'RFQ', 'number', 'status', '/purchasing/rfqs'],
      ['purchase_orders', 'purchase_orders', 'Purchase order', 'number', 'status', '/purchasing/orders'],
      ['grns', 'receipts', 'GRN', 'number', `coalesce(delivery_note_no,'')`, '/purchasing/receipts'],
      ['supplier_invoices', 'supplier_invoices', 'Supplier invoice', 'number', 'supplier_invoice_no', '/purchasing/invoices'],
      ['work_orders', 'work_orders', 'Work order', 'number', 'batch_no', '/production/work-orders'],
    ];
    const results = [];
    for (const [table, module, type, ref, label, path, global] of sources) {
      if (!user.permissions[`${module}:view`]) continue;
      const params: unknown[] = [`%${q.trim()}%`];
      const scope = global ? 'TRUE' : scopeFilter(user, module, 'view', 't', params);
      const found = await rows(pool,
        `SELECT id, ${ref} AS ref, ${label} AS label FROM ${table} t
          WHERE (${ref} ILIKE $1 OR ${label} ILIKE $1) AND ${scope} LIMIT 6`, params);
      results.push(...found.map((r) => ({ type, ref: r.ref, label: r.label, href: `${path}/${r.id}` })));
    }
    return results;
  }

  @SelfService()
  @Get('notifications')
  notifications(@User() user: CurrentUser) {
    return rows(pool, `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`, [user.id]);
  }

  @SelfService()
  @Post('notifications/:id/read')
  async read(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    await pool.query(`UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE id = $1 AND user_id = $2`, [id, user.id]);
    return { ok: true };
  }
}
