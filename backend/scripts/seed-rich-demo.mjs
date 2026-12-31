/**
 * Idempotent rich demonstration data seeder for TrendzOne ERP (LOCAL / DEV ONLY).
 * Refuses to run when NODE_ENV=production. Never deletes or resets existing records.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.NODE_ENV === 'production') {
  console.error('REFUSED: Do not run dummy data seeder in production.');
  process.exit(1);
}

const require = createRequire(import.meta.url);
const { Pool } = require(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'node_modules', 'pg'));

const url = process.env.DATABASE_URL ?? 'postgres://trendz:trendz-dev-only@127.0.0.1:54329/trendzone';
const needsSsl = /supabase\.co|supabase\.com|sslmode=require/i.test(url);
const pool = new Pool({
  connectionString: needsSsl ? url.replace(/([?&])sslmode=[^&]*&?/i, '$1').replace(/[?&]$/, '') : url,
  ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
});

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const branches = (await client.query('SELECT id, code FROM branches ORDER BY code')).rows;
    const users = (await client.query('SELECT id, email FROM users ORDER BY created_at')).rows;
    const taxes = (await client.query('SELECT id FROM tax_categories LIMIT 1')).rows;
    const units = (await client.query('SELECT code FROM units LIMIT 1')).rows;
    const channels = (await client.query('SELECT code FROM channels ORDER BY code')).rows.map((r) => r.code);

    if (!branches.length || users.length < 2 || !taxes.length || !units.length) {
      throw new Error('Run baseline migrate + seed first so branches, users, tax_categories, and units exist.');
    }

    const brA = branches[0].id;
    const brB = (branches[1] ?? branches[0]).id;
    const uSales = users.find((u) => u.email === 'sales@test.local')?.id ?? users[0].id;
    const uMgr = users.find((u) => u.email === 'manager@test.local')?.id ?? users[1].id;
    const uAdmin = users.find((u) => u.email === 'admin@test.local')?.id ?? users[0].id;
    const uGm = users.find((u) => u.email === 'gm@test.local')?.id ?? users[1].id;
    const uAcc = users.find((u) => u.email === 'accounts@test.local')?.id ?? users[1].id;
    const taxId = taxes[0].id;
    const unitCode = units[0].code;
    const ch = (i) => channels[i % channels.length];

    // 1. Warehouses & Bins
    const whData = [
      ['WH-CHN-FG', 'Chennai Finished Goods WH', brA],
      ['WH-CHN-RM', 'Chennai Raw Material Store', brA],
      ['WH-CBE-FG', 'Coimbatore Dispatch Depot', brB],
    ];
    for (const [code, name, bid] of whData) {
      await client.query(
        `INSERT INTO warehouses (branch_id, code, name, is_active) VALUES ($1,$2,$3,true) ON CONFLICT DO NOTHING`,
        [bid, code, name],
      );
    }
    const whs = (await client.query('SELECT id, code, branch_id FROM warehouses ORDER BY code')).rows;
    const whFg = whs.find((w) => w.code === 'WH-CHN-FG') ?? whs[0];
    const whRm = whs.find((w) => w.code === 'WH-CHN-RM') ?? whs[0];
    for (const [w, code, name] of [
      [whFg, 'A-01', 'Rack A Row 1'], [whFg, 'A-02', 'Rack A Row 2'],
      [whRm, 'R-01', 'Foam Bay 1'], [whRm, 'R-02', 'Fabric Rack 2'],
    ]) {
      await client.query(
        `INSERT INTO bins (warehouse_id, code, name, is_active) VALUES ($1,$2,$3,true) ON CONFLICT DO NOTHING`,
        [w.id, code, name],
      );
    }

    // 2. Products
    const prodData = [
      ['TC-MAT-001', 'DEMO Orthopedic Queen Mattress', '14500.00', '12800.00', '11500.00', 'Mattress'],
      ['TC-PIL-002', 'DEMO Memory Foam Pillow', '1490.00', '1200.00', '1050.00', 'Pillow'],
      ['TC-BBG-003', 'DEMO Classic Bean Bag XXL', '3290.00', '2800.00', '2500.00', 'Bean Bag'],
      ['TC-BOL-004', 'DEMO Velvet Bolster Cushion', '950.00', '800.00', '720.00', 'Cushion'],
      ['TC-PRO-005', 'DEMO Waterproof Mattress Protector', '1850.00', '1500.00', '1350.00', 'Protector'],
      ['TC-COM-006', 'DEMO Microfiber All-Season Comforter', '2990.00', '2500.00', '2250.00', 'Comforter'],
      ['TC-BED-007', 'DEMO Percale Cotton Bedsheet Set', '2190.00', '1850.00', '1650.00', 'Bedsheet'],
      ['TC-RAW-008', 'DEMO High-Density PU Foam Sheet', '680.00', '620.00', '590.00', 'Raw Material'],
    ];
    for (const [sku, name, r, w, d, cat] of prodData) {
      await client.query(
        `INSERT INTO products (sku, name, category, tax_category_id, unit_code, retail_price, wholesale_price, dealer_price, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true) ON CONFLICT (sku) DO NOTHING`,
        [sku, name, cat, taxId, unitCode, r, w, d],
      );
    }
    const prods = (await client.query('SELECT id, sku, name, retail_price FROM products ORDER BY sku')).rows;
    const p = (i) => prods[i % prods.length];

    // 3. Customers
    const custData = [
      ['CUST-001', 'Sri Lakshmi Home Furnishings', ch(0), brA, uSales, '500000.00'],
      ['CUST-002', 'Kovai Comforts Retail', ch(1), brA, uSales, '350000.00'],
      ['CUST-003', 'Deccan Sleep Studio', ch(2), brA, uMgr, '800000.00'],
      ['CUST-004', 'Royal Stay Boutique Hotels', ch(3), brA, uSales, '1200000.00'],
      ['CUST-005', 'Metro Living Online', ch(1), brB, uMgr, '450000.00'],
      ['CUST-006', 'Southern Foam Distributors', ch(2), brB, uMgr, '950000.00'],
      ['CUST-007', 'Madurai Lifestyle Interiors', ch(0), brA, uSales, '300000.00'],
      ['CUST-008', 'Apex Hospitality Group', ch(3), brA, uSales, '1500000.00'],
    ];
    for (const [code, name, channel, bid, owner, limit] of custData) {
      await client.query(
        `INSERT INTO customers (code, name, channel, branch_id, owner_id, credit_limit, credit_days)
         VALUES ($1,$2,$3,$4,$5,$6,30) ON CONFLICT (code) DO NOTHING`,
        [code, name, channel, bid, owner, limit],
      );
    }
    const custs = (await client.query('SELECT id, code, name, channel, branch_id, owner_id FROM customers ORDER BY code')).rows;
    const c = (i) => custs[i % custs.length];

    // 4. Leads
    const leadData = [
      ['LD-DEMO-001', 'Greenfield Resorts Enquiry', 'new', brA, uSales],
      ['LD-DEMO-002', 'Erode Mattress Dealers', 'contacted', brA, uSales],
      ['LD-DEMO-003', 'Salem Furniture Mart', 'quoted', brA, uMgr],
      ['LD-DEMO-004', 'Vellore Comfort Gallery', 'converted', brA, uSales],
      ['LD-DEMO-005', 'Trichy Bean Bag Hub', 'new', brB, uMgr],
      ['LD-DEMO-006', 'Karur Textile Exports', 'contacted', brB, uSales],
      ['LD-DEMO-007', 'Hosur Corporate Hostel', 'quoted', brA, uSales],
      ['LD-DEMO-008', 'Tirunelveli Home Needs', 'lost', brA, uSales],
    ];
    for (const [num, name, status, bid, owner] of leadData) {
      await client.query(
        `INSERT INTO leads (number, name, channel, status, branch_id, owner_id)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (number) DO NOTHING`,
        [num, name, ch(0), status, bid, owner],
      );
    }

    // 5. Quotations
    const quoteData = [
      ['QT-DEMO-001', 0, 'draft', '45000.00', '4500.00', '49500.00'],
      ['QT-DEMO-002', 1, 'sent', '82000.00', '8200.00', '90200.00'],
      ['QT-DEMO-003', 2, 'accepted', '145000.00', '14500.00', '159500.00'],
      ['QT-DEMO-004', 3, 'converted', '260000.00', '26000.00', '286000.00'],
      ['QT-DEMO-005', 4, 'rejected', '38000.00', '3800.00', '41800.00'],
      ['QT-DEMO-006', 5, 'sent', '118000.00', '11800.00', '129800.00'],
    ];
    for (const [num, ci, status, sub, tax, tot] of quoteData) {
      const cust = c(ci);
      await client.query(
        `INSERT INTO quotations (number, customer_id, branch_id, owner_id, channel, status, valid_until, price_mode, subtotal, tax_total, total, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'exclusive',$8,$9,$10,$4) ON CONFLICT (number) DO NOTHING`,
        [num, cust.id, cust.branch_id, cust.owner_id, cust.channel, status, addDays(21), sub, tax, tot],
      );
    }

    // 6. Sales Orders
    const soData = [
      ['SO-DEMO-001', 0, 'approved', '64000.00', '6400.00', '70400.00'],
      ['SO-DEMO-002', 1, 'approved', '112000.00', '11200.00', '123200.00'],
      ['SO-DEMO-003', 2, 'approved', '215000.00', '21500.00', '236500.00'],
      ['SO-DEMO-004', 3, 'submitted', '185000.00', '18500.00', '203500.00'],
      ['SO-DEMO-005', 4, 'approved', '89000.00', '8900.00', '97900.00'],
      ['SO-DEMO-006', 5, 'draft', '54000.00', '5400.00', '59400.00'],
      ['SO-DEMO-007', 6, 'rejected', '42000.00', '4200.00', '46200.00'],
      ['SO-DEMO-008', 7, 'approved', '340000.00', '34000.00', '374000.00'],
      ['SO-DEMO-009', 0, 'submitted', '76000.00', '7600.00', '83600.00'],
      ['SO-DEMO-010', 2, 'draft', '98000.00', '9800.00', '107800.00'],
    ];
    for (const [num, ci, status, sub, tax, tot] of soData) {
      const cust = c(ci);
      const isApp = status === 'approved';
      await client.query(
        `INSERT INTO sales_orders (number, customer_id, branch_id, owner_id, channel, status, due_date, payment_terms, delivery_address, price_mode, subtotal, tax_total, total, created_by, submitted_by, approved_by, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'Net 30','Chennai Central Warehouse, TN','exclusive',$8,$9,$10,$11,$11,$12,$13)
         ON CONFLICT (number) DO NOTHING`,
        [num, cust.id, cust.branch_id, cust.owner_id, cust.channel, status, addDays(14), sub, tax, tot, uSales, isApp ? uGm : null, isApp ? new Date() : null],
      );
    }
    const sos = (await client.query('SELECT id, number, customer_id, branch_id, owner_id, total FROM sales_orders ORDER BY number')).rows;

    // 7. Suppliers
    const suppData = [
      ['SUP-001', 'Apex Polyurethane Foams', 'approved', 30, 5],
      ['SUP-002', 'Coimbatore Cotton Mills', 'approved', 45, 7],
      ['SUP-003', 'Prime Zippers & Fasteners', 'approved', 15, 3],
      ['SUP-004', 'Kaveri Velvet Fabrics', 'pending', 30, 6],
      ['SUP-005', 'Bharat Packing Solutions', 'approved', 30, 4],
    ];
    for (const [code, name, status, days, lead] of suppData) {
      await client.query(
        `INSERT INTO suppliers (code, name, approval_status, credit_days, lead_time_days, created_by, approved_by, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (code) DO NOTHING`,
        [code, name, status, days, lead, uSales, status === 'approved' ? uGm : null, status === 'approved' ? new Date() : null],
      );
    }
    const supps = (await client.query('SELECT id, code, name FROM suppliers ORDER BY code')).rows;
    const s = (i) => supps[i % supps.length];

    // 8. BOMs
    for (let i = 0; i < 3; i++) {
      await client.query(
        `INSERT INTO boms (product_id, version, status, estimated_cost, created_by, approved_by, approved_at)
         VALUES ($1, 1, 'approved', $2, $3, $4, now()) ON CONFLICT DO NOTHING`,
        [p(i).id, (1200 + i * 450).toFixed(2), uSales, uGm],
      );
    }
    const boms = (await client.query('SELECT id, product_id, version FROM boms ORDER BY created_at LIMIT 5')).rows;

    // 9. Purchase Requisitions
    const prData = [
      ['PR-DEMO-001', 'shortage', 'open'],
      ['PR-DEMO-002', 'replenishment', 'ordered'],
      ['PR-DEMO-003', 'manual', 'open'],
      ['PR-DEMO-004', 'shortage', 'closed'],
      ['PR-DEMO-005', 'replenishment', 'ordered'],
    ];
    for (const [num, source, status] of prData) {
      await client.query(
        `INSERT INTO purchase_requisitions (number, branch_id, owner_id, source, required_by, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$3) ON CONFLICT (number) DO NOTHING`,
        [num, brA, uMgr, source, addDays(10), status],
      );
    }
    const prs = (await client.query('SELECT id, number FROM purchase_requisitions ORDER BY number')).rows;

    // 10. RFQs
    for (let i = 0; i < 3; i++) {
      await client.query(
        `INSERT INTO rfqs (number, requisition_id, branch_id, owner_id, due_date, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$4) ON CONFLICT (number) DO NOTHING`,
        [`RFQ-DEMO-00${i + 1}`, prs[i % prs.length].id, brA, uMgr, addDays(5 + i), ['draft', 'sent', 'awarded'][i]],
      );
    }

    // 11. Purchase Orders
    const poData = [
      ['PO-DEMO-001', 0, 'issued', '145000.00'],
      ['PO-DEMO-002', 1, 'partially_received', '92000.00'],
      ['PO-DEMO-003', 2, 'received', '38500.00'],
      ['PO-DEMO-004', 0, 'submitted', '118000.00'],
      ['PO-DEMO-005', 4, 'approved', '64000.00'],
      ['PO-DEMO-006', 1, 'draft', '51000.00'],
    ];
    for (const [num, si, status, total] of poData) {
      const app = !['draft', 'submitted'].includes(status);
      await client.query(
        `INSERT INTO purchase_orders (number, supplier_id, branch_id, owner_id, warehouse_id, source, status, subtotal, total, created_by, submitted_by, approved_by, approved_at)
         VALUES ($1,$2,$3,$4,$5,'direct',$6,$7,$7,$8,$8,$9,$10) ON CONFLICT (number) DO NOTHING`,
        [num, s(si).id, brA, uMgr, whRm.id, status, total, uSales, app ? uGm : null, app ? new Date() : null],
      );
    }
    const pos = (await client.query('SELECT id, number, supplier_id FROM purchase_orders ORDER BY number')).rows;

    // 12. Supplier Invoices
    const sinvData = [
      ['SINV-DEMO-001', 0, 'INV-APX-101', '145000.00', 'authorized'],
      ['SINV-DEMO-002', 1, 'INV-CCM-204', '92000.00', 'matched'],
      ['SINV-DEMO-003', 2, 'INV-PZF-088', '38500.00', 'draft'],
      ['SINV-DEMO-004', 3, 'INV-APX-112', '121500.00', 'exception'],
    ];
    for (const [num, pi, sref, tot, status] of sinvData) {
      const po = pos[pi % pos.length];
      await client.query(
        `INSERT INTO supplier_invoices (number, supplier_id, purchase_order_id, branch_id, owner_id, supplier_invoice_no, invoice_date, due_date, billed_total, status, created_by, decided_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (number) DO NOTHING`,
        [num, po.supplier_id, po.id, brA, uAcc, sref, today(), addDays(30), tot, status, uSales, status === 'authorized' ? uGm : null],
      );
    }

    // 13. Stock Balances & Reorder Levels
    for (let i = 0; i < Math.min(prods.length, 6); i++) {
      const qty = i === 1 || i === 4 ? 8 : 65 + i * 20;
      const val = (qty * 500).toFixed(2);
      const ex = await client.query(`SELECT id FROM stock_balances WHERE product_id=$1 AND warehouse_id=$2 AND stock_status='available'`, [prods[i].id, whFg.id]);
      if (!ex.rowCount) {
        await client.query(
          `INSERT INTO stock_balances (product_id, warehouse_id, stock_status, quantity, value) VALUES ($1,$2,'available',$3,$4)`,
          [prods[i].id, whFg.id, qty, val],
        );
      }
      await client.query(
        `INSERT INTO reorder_levels (product_id, warehouse_id, min_qty, reorder_qty) VALUES ($1,$2,25,50) ON CONFLICT DO NOTHING`,
        [prods[i].id, whFg.id],
      );
    }
    const qEx = await client.query(`SELECT id FROM stock_balances WHERE product_id=$1 AND warehouse_id=$2 AND stock_status='quarantine'`, [prods[0].id, whRm.id]);
    if (!qEx.rowCount) {
      await client.query(
        `INSERT INTO stock_balances (product_id, warehouse_id, stock_status, quantity, value) VALUES ($1,$2,'quarantine',14,9800.00)`,
        [prods[0].id, whRm.id],
      );
    }

    // 14. Machines
    const machData = [
      ['MCH-CUT-01', 'CNC Foam Cutter A', 'Cutting', 'operational'],
      ['MCH-ST-01', 'Industrial Stitching Line 1', 'Stitching', 'operational'],
      ['MCH-FIL-01', 'Bean Bag Vacuum Filler', 'Filling', 'maintenance'],
      ['MCH-QLT-01', 'Multi-Needle Quilting Unit', 'Finishing', 'operational'],
    ];
    for (const [code, name, dept, status] of machData) {
      await client.query(
        `INSERT INTO machines (code, name, department, branch_id, daily_capacity_minutes, daily_capacity_units, status)
         VALUES ($1,$2,$3,$4,480,120,$5) ON CONFLICT (code) DO NOTHING`,
        [code, name, dept, brA, status],
      );
    }

    // 15. Work Orders
    if (boms.length) {
      const woData = [
        ['WO-DEMO-001', 'planned', 40, 0],
        ['WO-DEMO-002', 'material_ready', 60, 0],
        ['WO-DEMO-003', 'in_progress', 50, 22],
        ['WO-DEMO-004', 'qc_pending', 30, 30],
        ['WO-DEMO-005', 'rework', 20, 15],
        ['WO-DEMO-006', 'completed', 45, 45],
      ];
      for (let i = 0; i < woData.length; i++) {
        const [num, status, target, comp] = woData[i];
        const bm = boms[i % boms.length];
        await client.query(
          `INSERT INTO work_orders (number, source, product_id, bom_id, bom_version, warehouse_id, branch_id, owner_id, target_qty, completed_qty, status, priority, created_by, approved_by)
           VALUES ($1,'replenishment',$2,$3,$4,$5,$6,$7,$8,$9,$10,'normal',$11,$12) ON CONFLICT (number) DO NOTHING`,
          [num, bm.product_id, bm.id, bm.version, whFg.id, brA, uMgr, target, comp, status, uSales, uGm],
        );
      }
    }

    // 16. Sales Invoices & Customer Receipts
    const invData = [
      ['INV-DEMO-001', 0, 'tax_invoice', 'issued', '70400.00', '0.00'],
      ['INV-DEMO-002', 1, 'tax_invoice', 'partially_paid', '123200.00', '50000.00'],
      ['INV-DEMO-003', 2, 'tax_invoice', 'paid', '236500.00', '236500.00'],
      ['INV-DEMO-004', 4, 'tax_invoice', 'issued', '97900.00', '0.00'],
    ];
    for (const [num, si, type, status, total, paid] of invData) {
      const so = sos[si % sos.length];
      await client.query(
        `INSERT INTO sales_invoices (number, invoice_type, sales_order_id, customer_id, branch_id, owner_id, due_date, total, paid_amount, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (number) DO NOTHING`,
        [num, type, so.id, so.customer_id, so.branch_id, so.owner_id, addDays(30), total, paid, status, uAcc],
      );
    }
    const rcpData = [
      ['RCP-DEMO-001', 1, 'upi', '50000.00'],
      ['RCP-DEMO-002', 2, 'bank_transfer', '236500.00'],
      ['RCP-DEMO-003', 0, 'card', '25000.00'],
    ];
    for (const [num, ci, mode, amt] of rcpData) {
      const cust = c(ci);
      await client.query(
        `INSERT INTO customer_receipts (number, customer_id, branch_id, owner_id, payment_mode, amount, allocated_amount, unapplied_amount, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,0,$6,'posted',$7) ON CONFLICT (number) DO NOTHING`,
        [num, cust.id, cust.branch_id, cust.owner_id, mode, amt, uAcc],
      );
    }

    // 17. Employees
    const empData = [
      ['EMP-001', 'Arun Kumar', 'Production', 'Production Supervisor', 'active'],
      ['EMP-002', 'Priya Nair', 'Sales', 'Senior Sales Executive', 'active'],
      ['EMP-003', 'Karthik Rajan', 'Warehouse', 'Storekeeper', 'active'],
      ['EMP-004', 'Divya Menon', 'Quality', 'Quality Officer', 'active'],
      ['EMP-005', 'Suresh Babu', 'Finance', 'Senior Accountant', 'active'],
      ['EMP-006', 'Meena Sundaram', 'HR', 'HR Executive', 'active'],
      ['EMP-007', 'Vikram Patel', 'Production', 'Stitching Operator', 'active'],
      ['EMP-008', 'Neha Sharma', 'Dispatch', 'Dispatch Coordinator', 'onboarding'],
    ];
    for (const [code, name, dept, desig, status] of empData) {
      await client.query(
        `INSERT INTO employees (employee_code, full_name, date_of_joining, branch_id, department, designation, employment_status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (employee_code) DO NOTHING`,
        [code, name, '2025-04-01', brA, dept, desig, status, uAdmin],
      );
    }

    // 18. Support Tickets
    const tktData = [
      ['TKT-DEMO-001', 'warranty', 'high', 'open', 'Zipper seam replacement under warranty'],
      ['TKT-DEMO-002', 'delivery', 'normal', 'in_progress', 'Delayed carton delivery in Coimbatore'],
      ['TKT-DEMO-003', 'complaint', 'normal', 'resolved', 'Shade mismatch on sample cushion cover'],
      ['TKT-DEMO-004', 'billing', 'low', 'closed', 'Clarification on invoice GST breakup'],
      ['TKT-DEMO-005', 'replacement', 'urgent', 'open', 'Damaged foam corner in transit'],
    ];
    for (let i = 0; i < tktData.length; i++) {
      const [num, cat, pri, status, subj] = tktData[i];
      await client.query(
        `INSERT INTO support_tickets (number, customer_id, category, priority, status, subject, description, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (number) DO NOTHING`,
        [num, c(i).id, cat, pri, status, subj, `Demonstration ticket: ${subj}`, uSales],
      );
    }

    // 19. CMS Pages
    const cmsData = [
      ['home-hero', 'home', 'Trendz Comfortz — Sleep & Living', 'published'],
      ['about-us', 'page', 'Our Craftsmanship Story', 'published'],
      ['franchise-info', 'franchise', 'Partner With Trendz Comfortz', 'approved'],
      ['monsoon-sale', 'promotion', 'Monsoon Comfort Festival', 'draft'],
    ];
    for (const [slug, type, title, status] of cmsData) {
      const rev = status === 'published' || status === 'approved';
      await client.query(
        `INSERT INTO cms_pages (slug, page_type, title, body, published_title, published_body, status, published_at, created_by, reviewed_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (slug) DO NOTHING`,
        [slug, type, title, `<p>${title} — demonstration content.</p>`, status === 'published' ? title : null, status === 'published' ? `<p>${title}</p>` : null, status, status === 'published' ? new Date() : null, uSales, rev ? uGm : null],
      );
    }

    await client.query('COMMIT');
    console.log('Rich dummy data seeded successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
