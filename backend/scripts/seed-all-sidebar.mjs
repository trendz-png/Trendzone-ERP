/**
 * Completes dummy data for EVERY remaining sidebar option (LOCAL / DEV ONLY).
 * Idempotent: safe to re-run without duplicating records. Refuses NODE_ENV=production.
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
    const whs = (await client.query('SELECT id, code, branch_id FROM warehouses ORDER BY code')).rows;
    const users = (await client.query('SELECT id, email FROM users ORDER BY created_at')).rows;
    const taxes = (await client.query('SELECT id, gst_rate FROM tax_categories LIMIT 1')).rows;
    const prods = (await client.query('SELECT id, sku, name, retail_price FROM products ORDER BY sku')).rows;
    const supps = (await client.query('SELECT id, code FROM suppliers ORDER BY code')).rows;
    const boms = (await client.query('SELECT id, product_id, version FROM boms ORDER BY created_at')).rows;
    const quotes = (await client.query('SELECT id, number FROM quotations ORDER BY number')).rows;
    const sos = (await client.query('SELECT id, number, status, branch_id, owner_id, customer_id FROM sales_orders ORDER BY number')).rows;
    const pos = (await client.query('SELECT id, number, supplier_id, warehouse_id, branch_id, owner_id FROM purchase_orders ORDER BY number')).rows;
    const wos = (await client.query('SELECT id, number FROM work_orders ORDER BY number')).rows;
    const emps = (await client.query('SELECT id, full_name FROM employees ORDER BY employee_code')).rows;
    const accs = (await client.query('SELECT id, code, account_type FROM accounts ORDER BY code')).rows;

    const brA = branches[0].id;
    const whFg = whs.find((w) => w.code === 'WH-CHN-FG') ?? whs[0];
    const whRm = whs.find((w) => w.code === 'WH-CHN-RM') ?? whs[0];
    const whB = whs.find((w) => w.code === 'WH-CBE-FG') ?? whs[whs.length - 1];
    const uSales = users.find((u) => u.email === 'sales@test.local')?.id ?? users[0].id;
    const uMgr = users.find((u) => u.email === 'manager@test.local')?.id ?? users[1].id;
    const uAdmin = users.find((u) => u.email === 'admin@test.local')?.id ?? users[0].id;
    const uGm = users.find((u) => u.email === 'gm@test.local')?.id ?? users[1].id;
    const uAcc = users.find((u) => u.email === 'accounts@test.local')?.id ?? users[1].id;
    const taxId = taxes[0].id;
    const taxRate = Number(taxes[0].gst_rate);
    const rawProd = prods.find((p) => p.sku.includes('RAW')) ?? prods[prods.length - 1];

    // 1. quotation_lines
    for (let i = 0; i < quotes.length; i++) {
      const q = quotes[i];
      const ex = await client.query('SELECT 1 FROM quotation_lines WHERE quotation_id=$1 LIMIT 1', [q.id]);
      if (!ex.rowCount) {
        const pr = prods[i % prods.length];
        const unit = Number(pr.retail_price);
        const qty = 5 + i;
        const net = qty * unit;
        const tax = net * (taxRate / 100);
        await client.query(
          `INSERT INTO quotation_lines (quotation_id, line_no, product_id, description, quantity, list_price, unit_price, discount_pct, tax_category_id, tax_rate, net_amount, tax_amount, total_amount)
           VALUES ($1,1,$2,$3,$4,$5,$5,0,$6,$7,$8,$9,$10)`,
          [q.id, pr.id, pr.name, qty, unit.toFixed(2), taxId, taxRate, net.toFixed(2), tax.toFixed(2), (net + tax).toFixed(2)],
        );
      }
    }

    // 2. sales_order_lines + fulfilment_handoffs + fulfilment_lines + material_requirements (/fulfilment!)
    for (let i = 0; i < sos.length; i++) {
      const so = sos[i];
      const pr = prods[i % prods.length];
      let line = (await client.query('SELECT id FROM sales_order_lines WHERE sales_order_id=$1 LIMIT 1', [so.id])).rows[0];
      if (!line) {
        const unit = Number(pr.retail_price);
        const qty = 4 + (i % 5);
        const net = qty * unit;
        const tax = net * (taxRate / 100);
        line = (await client.query(
          `INSERT INTO sales_order_lines (sales_order_id, line_no, product_id, description, quantity, list_price, unit_price, discount_pct, tax_category_id, tax_rate, net_amount, tax_amount, total_amount)
           VALUES ($1,1,$2,$3,$4,$5,$5,0,$6,$7,$8,$9,$10) RETURNING id`,
          [so.id, pr.id, pr.name, qty, unit.toFixed(2), taxId, taxRate, net.toFixed(2), tax.toFixed(2), (net + tax).toFixed(2)],
        )).rows[0];
      }
      if (so.status === 'approved') {
        await client.query(
          `INSERT INTO fulfilment_handoffs (sales_order_id, lines, status)
           VALUES ($1, $2::jsonb, 'awaiting_availability_check') ON CONFLICT (sales_order_id) DO NOTHING`,
          [so.id, JSON.stringify([{ sales_order_line_id: line.id, product_id: pr.id, quantity: 4 + (i % 5) }])],
        );
        const flEx = await client.query('SELECT 1 FROM fulfilment_lines WHERE sales_order_line_id=$1 LIMIT 1', [line.id]);
        if (!flEx.rowCount) {
          await client.query(
            `INSERT INTO fulfilment_lines (sales_order_id, sales_order_line_id, product_id, warehouse_id, status, ordered_qty, checked_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [so.id, line.id, pr.id, whFg.id, i % 2 === 0 ? 'shortage' : 'covered', 4 + (i % 5), uMgr],
          );
        }
        if (i % 2 === 0) {
          const mrEx = await client.query('SELECT 1 FROM material_requirements WHERE sales_order_line_id=$1 LIMIT 1', [line.id]);
          if (!mrEx.rowCount) {
            await client.query(
              `INSERT INTO material_requirements (sales_order_id, sales_order_line_id, product_id, warehouse_id, required_qty, status)
               VALUES ($1,$2,$3,$4,$5,'open')`,
              [so.id, line.id, rawProd.id, whRm.id, 30 + i * 5],
            );
          }
        }
      }
    }

    // 3. bom_components
    for (const bm of boms) {
      const ex = await client.query('SELECT 1 FROM bom_components WHERE bom_id=$1 LIMIT 1', [bm.id]);
      if (!ex.rowCount) {
        await client.query(
          `INSERT INTO bom_components (bom_id, line_no, component_id, quantity_per, waste_pct) VALUES ($1,1,$2,2.5,5)`,
          [bm.id, rawProd.id],
        );
      }
    }

    // 4. purchase_order_lines + grns + grn_lines (/purchasing/receipts & /purchasing/inspections!)
    let firstPoLineId = null;
    let firstGrnLineId = null;
    for (let i = 0; i < pos.length; i++) {
      const po = pos[i];
      let pol = (await client.query('SELECT id FROM purchase_order_lines WHERE purchase_order_id=$1 LIMIT 1', [po.id])).rows[0];
      if (!pol) {
        const qty = 50 + i * 10;
        const unit = 500;
        const net = qty * unit;
        const tax = net * (taxRate / 100);
        pol = (await client.query(
          `INSERT INTO purchase_order_lines (purchase_order_id, line_no, product_id, description, quantity, unit_price, tax_category_id, tax_rate, net_amount, tax_amount, total_amount, received_qty)
           VALUES ($1,1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [po.id, rawProd.id, rawProd.name, qty, unit.toFixed(2), taxId, taxRate, net.toFixed(2), tax.toFixed(2), (net + tax).toFixed(2), i < 2 ? 20 : 0],
        )).rows[0];
      }
      if (i === 0) firstPoLineId = pol.id;
      if (i < 2) {
        const gNum = `GRN-DEMO-00${i + 1}`;
        await client.query(
          `INSERT INTO grns (number, purchase_order_id, supplier_id, warehouse_id, branch_id, owner_id, received_on, delivery_note_no, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'posted',$9) ON CONFLICT (number) DO NOTHING`,
          [gNum, po.id, po.supplier_id, po.warehouse_id, po.branch_id, po.owner_id, today(), `DN-2026-${101 + i}`, uMgr],
        );
        const g = (await client.query('SELECT id FROM grns WHERE number=$1', [gNum])).rows[0];
        let gl = (await client.query('SELECT id FROM grn_lines WHERE grn_id=$1 LIMIT 1', [g.id])).rows[0];
        if (!gl) {
          gl = (await client.query(
            `INSERT INTO grn_lines (grn_id, line_no, po_line_id, product_id, quantity, accepted_qty, rejected_qty, condition)
             VALUES ($1,1,$2,$3,20,0,0,'good') RETURNING id`,
            [g.id, pol.id, rawProd.id],
          )).rows[0];
        }
        if (i === 0) firstGrnLineId = gl.id;
      }
    }

    // 5. supplier_returns (/purchasing/returns)
    if (firstGrnLineId && firstPoLineId && supps.length) {
      await client.query(
        `INSERT INTO supplier_returns (number, grn_line_id, po_line_id, supplier_id, warehouse_id, branch_id, owner_id, quantity, reason, status, created_by)
         VALUES ('SRET-DEMO-001',$1,$2,$3,$4,$5,$6,2,'Damaged edge on sample foam sheet','pending_approval',$7)
         ON CONFLICT (number) DO NOTHING`,
        [firstGrnLineId, firstPoLineId, supps[0].id, whRm.id, brA, uMgr, uSales],
      );
    }

    // 6. qc_checklists + final_inspections (/production/checklists & /production/qc)
    for (const name of ['Orthopedic Mattress Final QC', 'Bean Bag Stitching & Fill QC', 'Pillow Loft & Cover QC']) {
      const ex = await client.query('SELECT 1 FROM qc_checklists WHERE name=$1 LIMIT 1', [name]);
      if (!ex.rowCount) {
        await client.query(`INSERT INTO qc_checklists (name, created_by) VALUES ($1,$2)`, [name, uMgr]);
      }
    }
    if (wos.length >= 2) {
      await client.query(
        `INSERT INTO final_inspections (number, work_order_id, inspector_id, inspected_qty, accepted_qty, rejected_qty, outcome, remarks)
         VALUES ('FQC-DEMO-001',$1,$2,30,28,2,'passed','2 minor stitch marks sent for rework')
         ON CONFLICT (number) DO NOTHING`,
        [wos[0].id, uMgr],
      );
    }

    // 7. stock_transfers, stock_adjustments & stock_ledger (/inventory/*)
    await client.query(
      `INSERT INTO stock_transfers (number, from_warehouse_id, to_warehouse_id, branch_id, owner_id, created_by)
       VALUES ('TRF-DEMO-001',$1,$2,$3,$4,$4) ON CONFLICT (number) DO NOTHING`,
      [whFg.id, whB.id, brA, uMgr],
    );
    await client.query(
      `INSERT INTO stock_adjustments (number, kind, warehouse_id, branch_id, owner_id, reason, status, created_by)
       VALUES ('ADJ-DEMO-001','count',$1,$2,$3,'Monthly physical cycle count variance','pending',$4)
       ON CONFLICT (number) DO NOTHING`,
      [whFg.id, brA, uMgr, uSales],
    );
    const ledCnt = (await client.query('SELECT count(*)::int AS n FROM stock_ledger')).rows[0].n;
    if (ledCnt === 0) {
      await client.query(
        `INSERT INTO stock_ledger (txn_type, product_id, warehouse_id, stock_status, quantity, value, reference_type, actor_id, remarks)
         VALUES ('opening',$1,$2,'available',65,32500.00,'opening_balance',$3,'Initial demo opening stock')`,
        [prods[0].id, whFg.id, uAdmin],
      );
    }

    // 8. packing_lists, shipments & sales_returns (/dispatch & /dispatch/returns)
    const appSo = sos.find((s) => s.status === 'approved') ?? sos[0];
    if (appSo) {
      await client.query(
        `INSERT INTO packing_lists (number, sales_order_id, warehouse_id, branch_id, owner_id, status, created_by)
         VALUES ('PKL-DEMO-001',$1,$2,$3,$4,'packed',$4) ON CONFLICT (number) DO NOTHING`,
        [appSo.id, whFg.id, appSo.branch_id, appSo.owner_id],
      );
      await client.query(
        `INSERT INTO shipments (number, sales_order_id, warehouse_id, branch_id, owner_id, transporter, vehicle_no, status, freight_cost, created_by)
         VALUES ('SHP-DEMO-001',$1,$2,$3,$4,'BlueDart Express','TN-09-AB-1234','in_transit',1850.00,$4) ON CONFLICT (number) DO NOTHING`,
        [appSo.id, whFg.id, appSo.branch_id, appSo.owner_id],
      );
      const sol = (await client.query('SELECT id, product_id FROM sales_order_lines WHERE sales_order_id=$1 LIMIT 1', [appSo.id])).rows[0];
      if (sol) {
        await client.query(
          `INSERT INTO sales_returns (number, sales_order_id, sales_order_line_id, product_id, warehouse_id, branch_id, owner_id, quantity, reason, created_by)
           VALUES ('RET-DEMO-001',$1,$2,$3,$4,$5,$6,1,'Outer polybag torn in transit',$6) ON CONFLICT (number) DO NOTHING`,
          [appSo.id, sol.id, sol.product_id, whFg.id, appSo.branch_id, appSo.owner_id],
        );
      }
    }

    // 9. journal_entries + journal_lines + expenses (/finance/accounting)
    if (accs.length >= 2) {
      const cashAcc = accs.find((a) => a.account_type === 'asset') ?? accs[0];
      const expAcc = accs.find((a) => a.account_type === 'expense') ?? accs[1];
      await client.query(
        `INSERT INTO journal_entries (number, reference_type, memo, total_debit, total_credit, status, created_by)
         VALUES ('JE-DEMO-001','expense','Demo factory electricity & packing supplies',12500.00,12500.00,'posted',$1)
         ON CONFLICT (number) DO NOTHING`,
        [uAcc],
      );
      const je = (await client.query("SELECT id FROM journal_entries WHERE number='JE-DEMO-001'")).rows[0];
      const jlEx = await client.query('SELECT 1 FROM journal_lines WHERE journal_entry_id=$1 LIMIT 1', [je.id]);
      if (!jlEx.rowCount) {
        await client.query(
          `INSERT INTO journal_lines (journal_entry_id, line_no, account_id, debit, credit, branch_id, description)
           VALUES ($1,1,$2,12500.00,0,$4,'Packing supplies expense'), ($1,2,$3,0,12500.00,$4,'Cash/Bank outflow')`,
          [je.id, expAcc.id, cashAcc.id, brA],
        );
      }
      await client.query(
        `INSERT INTO expenses (number, branch_id, owner_id, category_account_id, pay_account_id, vendor_name, amount, tax_amount, total, status, created_by, approved_by)
         VALUES ('EXP-DEMO-001',$1,$2,$3,$4,'Chennai Power & Packing',12500.00,0,12500.00,'paid',$2,$5)
         ON CONFLICT (number) DO NOTHING`,
        [brA, uAcc, expAcc.id, cashAcc.id, uGm],
      );
    }

    // 10. HRMS: shifts, leave_types, leave_requests, attendance_records, hr_tasks, payroll_runs, job_vacancies
    for (const [code, name, s, e] of [
      ['SHIFT-A', 'General Shift (Day)', '09:00', '18:00'],
      ['SHIFT-B', 'Factory Evening Shift', '14:00', '22:00'],
    ]) {
      await client.query(
        `INSERT INTO shifts (code, name, start_time, end_time) VALUES ($1,$2,$3,$4) ON CONFLICT (code) DO NOTHING`,
        [code, name, s, e],
      );
    }
    for (const [code, name, ent] of [
      ['CL', 'Casual Leave', 12], ['SL', 'Sick Leave', 8], ['EL', 'Earned Leave', 15],
    ]) {
      await client.query(
        `INSERT INTO leave_types (code, name, annual_entitlement) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING`,
        [code, name, ent],
      );
    }
    const lt = (await client.query("SELECT id FROM leave_types WHERE code='CL'")).rows[0];
    if (emps.length >= 2 && lt) {
      const lrEx = await client.query('SELECT 1 FROM leave_requests WHERE employee_id=$1 LIMIT 1', [emps[0].id]);
      if (!lrEx.rowCount) {
        await client.query(
          `INSERT INTO leave_requests (employee_id, leave_type_id, from_date, to_date, days, status, reason, requested_by)
           VALUES ($1,$2,$3,$4,2,'pending','Family function',$5)`,
          [emps[0].id, lt.id, addDays(3), addDays(4), uSales],
        );
      }
      for (let i = 0; i < Math.min(emps.length, 5); i++) {
        await client.query(
          `INSERT INTO attendance_records (employee_id, attendance_date, worked_minutes, overtime_minutes, status, source)
           VALUES ($1,$2,480,$3,'present','manual') ON CONFLICT DO NOTHING`,
          [emps[i].id, today(), i === 0 ? 60 : 0],
        );
      }
      const tEx = await client.query('SELECT 1 FROM hr_tasks WHERE employee_id=$1 LIMIT 1', [emps[0].id]);
      if (!tEx.rowCount) {
        await client.query(
          `INSERT INTO hr_tasks (employee_id, title, status, created_by) VALUES ($1,'Complete daily cutting target — 50 queen sheets','in_progress',$2)`,
          [emps[0].id, uMgr],
        );
      }
    }
    await client.query(
      `INSERT INTO payroll_runs (number, period_year, period_month, branch_id, status, created_by)
       VALUES ('PAY-DEMO-2026-12',2026,12,$1,'draft',$2) ON CONFLICT (number) DO NOTHING`,
      [brA, uAdmin],
    );
    await client.query(
      `INSERT INTO job_vacancies (code, title, department, branch_id, status, created_by)
       VALUES ('JOB-DEMO-001','Senior Mattress Quilting Operator','Production',$1,'open',$2),
              ('JOB-DEMO-002','Regional Dealer Sales Manager','Sales',$1,'open',$2)
       ON CONFLICT (code) DO NOTHING`,
      [brA, uAdmin],
    );

    await client.query('COMMIT');
    console.log('ALL sidebar tables seeded successfully!');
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
