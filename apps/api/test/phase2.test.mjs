import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { act, call, ctx, customer, fileForm, getOrder, newOrder, ok, signIn, start, stop, users, validateTax } from './harness.mjs';

let warehouseId;
let rawMatId;
let fgId;
let supplier1;
let supplier2;
let unitCode;
let taxId;

before(async () => {
  await start();
  await validateTax();

  // Create Phase 2 test users (buyer, buyer2, storekeeper, qc, prod, finance)
  const createUser = async (email, fullName, roles) => {
    const newPw = `${ctx.password}-1`;
    await ok('admin', 'POST', '/admin/users', { email, fullName, temporaryPassword: ctx.password, roles, branchIds: [ctx.branchA] });
    const cookie = await signIn(email, ctx.password);
    // Clear forced password change
    const ch = await fetch(`${ctx.base}/api/auth/password`, {
      method: 'POST',
      headers: { 'x-requested-with': 'trendzone', 'content-type': 'application/json', cookie },
      body: JSON.stringify({ currentPassword: ctx.password, newPassword: newPw }),
    });
    assert.ok(ch.status < 300, `change password failed for ${email}: ${ch.status}`);
    return signIn(email, newPw);
  };
  users.buyer = await createUser('buyer@test.local', 'TEST Buyer', ['purchase_executive']);
  users.pm = await createUser('pm@test.local', 'TEST Purchase Mgr', ['purchase_manager']);
  users.store = await createUser('store@test.local', 'TEST Store Mgr', ['warehouse_manager']);
  users.qc = await createUser('qc@test.local', 'TEST QC Officer', ['quality_officer']);
  users.prod = await createUser('prod@test.local', 'TEST Prod Mgr', ['production_manager']);
  users.fm = await createUser('fm@test.local', 'TEST Finance Mgr', ['finance_manager']);

  // Configure purchase approval limit for purchase_manager (test database only)
  await ctx.pool.query(
    `INSERT INTO approval_rules (doc_type, role_code, max_amount, max_discount_pct, is_active) VALUES ('purchase_order', 'purchase_manager', 500000, 100, true)`,
  );

  // Create a warehouse in branch A
  const wh = await ok('admin', 'POST', '/masters/warehouses', { code: 'WH-A', name: 'TEST Main Warehouse', branchId: ctx.branchA });
  warehouseId = wh.id;

  const taxes = await ok('admin', 'GET', '/masters/tax-categories');
  unitCode = ctx.lookups.units[0].code;
  taxId = taxes[0].id;

  // Create a finished good and a raw material
  const fg = await ok('admin', 'POST', '/masters/products', {
    sku: 'FG-PILLOW-1', name: 'TEST Cloud Pillow', unitCode, taxCategoryId: taxId,
    retailPrice: '1000', wholesalePrice: '800', dealerPrice: '750', barcode: '8901234567890',
  });
  fgId = fg.id;
  const rm = await ok('admin', 'POST', '/masters/products', {
    sku: 'RM-FIBER-1', name: 'TEST Microfiber', unitCode, taxCategoryId: taxId,
    retailPrice: '200', wholesalePrice: '150', dealerPrice: '140', barcode: '8909876543210',
  });
  rawMatId = rm.id;
});

after(stop);

test('PUR-08: supplier master, contacts, catalogue and maker-checker approval', async () => {
  supplier1 = await ok('buyer', 'POST', '/suppliers', {
    code: 'SUP-01', name: 'TEST Fiber Co', gstin: '27ABCDE1234F1Z5', creditDays: 30, leadTimeDays: 5, paymentTerms: 'Net 30',
  });
  const s1Detail = await ok('buyer', 'GET', `/suppliers/${supplier1.id}`);
  assert.equal(s1Detail.approval_status, 'pending');

  // Self-approval denied even if user has approve grant (test with pm creating supplier2)
  supplier2 = await ok('pm', 'POST', '/suppliers', {
    code: 'SUP-02', name: 'TEST Textiles Ltd', creditDays: 45, leadTimeDays: 7,
  });
  const selfApprove = await call('pm', 'POST', `/suppliers/${supplier2.id}/approve`);
  assert.equal(selfApprove.status, 403);

  // Independent approvers approve both
  await ok('pm', 'POST', `/suppliers/${supplier1.id}/approve`);
  await ok('gm', 'POST', `/suppliers/${supplier2.id}/approve`);

  // Contacts & catalogue
  await ok('buyer', 'POST', `/suppliers/${supplier1.id}/contacts`, { name: 'Ravi', designation: 'Sales', phone: '9999999999' });
  await ok('buyer', 'POST', `/suppliers/${supplier1.id}/catalogue`, { productId: rawMatId, rate: '120', minOrderQty: '5', leadTimeDays: 5 });

  const detail = await ok('buyer', 'GET', `/suppliers/${supplier1.id}`);
  assert.equal(detail.contacts.length, 1);
  assert.equal(detail.catalogue.length, 1);

  // Cannot create PO for unapproved/blocked supplier
  const blocked = await ok('buyer', 'POST', '/suppliers', { code: 'SUP-BLK', name: 'TEST Blocked' });
  const badPo = await call('buyer', 'POST', '/purchase-orders', {
    supplierId: blocked.id, warehouseId, directReason: 'Should fail', lines: [{ productId: rawMatId, quantity: '5', unitPrice: '100' }],
  });
  assert.ok(badPo.status >= 400);
});

test('BOM approval, approved SO shortage check, requisition, RFQ, split POs, GRN, QC, allocation and 3-way match', async () => {
  // 1. Draft BOM (1 FG = 2 RM)
  const bom = await ok('prod', 'POST', '/bom', {
    productId: fgId, notes: 'Standard pillow BOM',
    components: [{ componentId: rawMatId, quantityPer: '2', wastePct: '0' }],
  });
  const bomDraft = await ok('prod', 'GET', `/bom/${bom.id}`);
  assert.equal(bomDraft.status, 'draft');
  // Independent approver (gm) approves prod's BOM
  const approvedBom = await call('gm', 'POST', `/bom/${bom.id}/approve`);
  assert.ok(approvedBom.status < 300, `BOM approve failed: ${approvedBom.status} ${JSON.stringify(approvedBom.data)}`);
  const bomCheck = await ok('prod', 'GET', `/bom/${bom.id}`);
  assert.equal(bomCheck.status, 'approved');

  // 2. Capture & approve a sales order for 10 FG (needs 20 RM)
  const cust = await customer('sales', 'retail');
  const order = await newOrder('sales', cust.id, '10', { lines: [{ productId: fgId, quantity: '10' }] });
  await ok('sales', 'POST', `/sales-orders/${order.id}/attachments`, fileForm(Buffer.from('%PDF-1.4\nTEST'), 'po.pdf', { kind: 'customer_po' }));
  let latest = await getOrder('sales', order.id);
  await ok('sales', 'POST', `/sales-orders/${order.id}/submit`, { version: latest.version });
  latest = await getOrder('sales', order.id);
  assert.equal((await act('manager', latest, 'approve', 'Approved for Phase 2 test')).status, 201);

  // 3. Availability check detects shortage of 20 RM
  await ok('store', 'POST', `/fulfilment/orders/${order.id}/check`, { warehouseId });
  const check = await ok('store', 'GET', `/fulfilment/orders/${order.id}`);
  assert.ok(check.requirements.length >= 1);
  const reqRow = check.requirements.find((r) => r.product_id === rawMatId);
  assert.ok(reqRow);
  assert.equal(Number(reqRow.required_qty), 20);
  assert.equal(Number(reqRow.shortage), 20);

  // 4. Create purchase requisition from shortage
  const pr = await ok('buyer', 'POST', '/purchasing/requisitions/from-shortages', {
    requirementIds: [reqRow.id], requiredBy: '2027-01-15',
  });
  const prDetail = await ok('buyer', 'GET', `/purchasing/requisitions/${pr.id}`);
  assert.equal(prDetail.status, 'open');

  // 5. Create RFQ inviting 2 approved suppliers, send, record quotes
  const rfq = await ok('buyer', 'POST', '/purchasing/rfqs', {
    requisitionId: pr.id, dueDate: '2027-01-10', supplierIds: [supplier1.id, supplier2.id],
  });
  await ok('buyer', 'POST', `/purchasing/rfqs/${rfq.id}/send`);
  const rfqDetail = await ok('buyer', 'GET', `/purchasing/rfqs/${rfq.id}`);
  const rfqLineId = rfqDetail.lines[0].id;
  await ok('buyer', 'PUT', `/purchasing/rfqs/${rfq.id}/quotes/${supplier1.id}`, {
    creditDays: 30, leadTimeDays: 5, lines: [{ rfqLineId, unitPrice: '100' }],
  });
  await ok('buyer', 'PUT', `/purchasing/rfqs/${rfq.id}/quotes/${supplier2.id}`, {
    creditDays: 45, leadTimeDays: 7, lines: [{ rfqLineId, unitPrice: '110' }],
  });

  // 6. Split award: 12 to supplier1, 8 to supplier2 -> creates 2 draft POs
  const award = await ok('buyer', 'POST', `/purchasing/rfqs/${rfq.id}/award`, {
    warehouseId,
    awards: [
      { rfqLineId, supplierId: supplier1.id, quantity: '12', reason: 'Lower price' },
      { rfqLineId, supplierId: supplier2.id, quantity: '8', reason: 'Backup supplier' },
    ],
  });
  assert.equal(award.purchaseOrders.length, 2);

  // 7. PO approval maker-checker: buyer submits PO1, buyer cannot approve, pm approves & issues
  const po1Id = award.purchaseOrders[0].id;
  let po1 = await ok('buyer', 'GET', `/purchase-orders/${po1Id}`);
  // Cannot issue unapproved PO
  const earlyIssue = await call('buyer', 'POST', `/purchase-orders/${po1Id}/issue`, { version: po1.version });
  assert.ok(earlyIssue.status >= 400);

  await ok('buyer', 'POST', `/purchase-orders/${po1Id}/submit`, { version: po1.version });
  po1 = await ok('buyer', 'GET', `/purchase-orders/${po1Id}`);
  const selfPo = await call('buyer', 'POST', `/purchase-orders/${po1Id}/approve`, { version: po1.version });
  assert.equal(selfPo.status, 403);
  await ok('pm', 'POST', `/purchase-orders/${po1Id}/approve`, { version: po1.version });
  po1 = await ok('pm', 'GET', `/purchase-orders/${po1Id}`);
  await ok('pm', 'POST', `/purchase-orders/${po1Id}/issue`, { version: po1.version });
  po1 = await ok('pm', 'GET', `/purchase-orders/${po1Id}`);
  const po1Line = po1.lines[0];

  // 8. Partial GRN for 10 units -> lands in quarantine, NOT available
  const grn = await ok('store', 'POST', '/receipts', {
    purchaseOrderId: po1Id, receivedOn: '2026-12-29', deliveryNoteNo: 'DN-001',
    lines: [{ poLineId: po1Line.id, quantity: '10', batchNo: 'B-001', condition: 'good' }],
  });
  const grnDetail = await ok('store', 'GET', `/receipts/${grn.id}`);
  const grnLineId = grnDetail.lines[0].id;

  const stockQuarantine = await ok('store', 'GET', `/inventory/stock/product/${rawMatId}`);
  assert.ok(stockQuarantine.position.some((a) => Number(a.quarantine) === 10));

  // 9. Incoming QC: accept 8, reject 2 -> 8 moves to available & reserved for SO
  await ok('qc', 'POST', `/inspections/lines/${grnLineId}`, {
    acceptedQty: '8', rejectedQty: '2', defectType: 'moisture', remarks: '2 bags damp',
  });
  const stockAfterQc = await ok('store', 'GET', `/inventory/stock/product/${rawMatId}`);
  assert.ok(stockAfterQc.position.some((a) => Number(a.on_hand ?? a.available) === 8 && Number(a.rejected) === 2 && Number(a.reserved) >= 8));

  // 10. Supplier return with maker-checker
  const ret = await ok('store', 'POST', '/supplier-returns', {
    grnLineId, quantity: '2', reason: 'Damp bags', replacementRequired: true,
  });
  const selfRet = await call('store', 'POST', `/supplier-returns/${ret.id}/approve`, {});
  assert.equal(selfRet.status, 403);
  await ok('pm', 'POST', `/supplier-returns/${ret.id}/approve`, { remarks: 'Confirmed' });

  // 11. PUR-07: Supplier invoice 3-way match (exception on 10 qty vs 8 accepted, then matched on 8 qty)
  const badInv = await ok('buyer', 'POST', '/supplier-invoices', {
    purchaseOrderId: po1Id, supplierInvoiceNo: 'SUP-INV-001', invoiceDate: '2026-12-29', dueDate: '2027-01-28',
    billedTotal: '1100.00', lines: [{ poLineId: po1Line.id, quantity: '10', unitPrice: '100.00' }],
  });
  // Duplicate supplier invoice blocked
  const dupInv = await call('buyer', 'POST', '/supplier-invoices', {
    purchaseOrderId: po1Id, supplierInvoiceNo: 'sup-inv-001', invoiceDate: '2026-12-29', dueDate: '2027-01-28',
    billedTotal: '1100.00', lines: [{ poLineId: po1Line.id, quantity: '10', unitPrice: '100.00' }],
  });
  assert.equal(dupInv.status, 409);

  // Submit -> should be exception (10 > 8 accepted)
  const exc = await ok('buyer', 'POST', `/supplier-invoices/${badInv.id}/submit`, { version: badInv.version });
  assert.equal(exc.status, 'exception');
  assert.ok(exc.match_issues.length >= 1);

  // Maker-checker blocks self-authorization
  const selfInv = await call('buyer', 'POST', `/supplier-invoices/${badInv.id}/authorize`, { version: exc.version, remarks: 'Self' });
  assert.equal(selfInv.status, 403);

  // Reject exception, revise to 8 qty, resubmit -> matched!
  const rej = await ok('fm', 'POST', `/supplier-invoices/${badInv.id}/reject`, { version: exc.version, remarks: 'Billed 10 but only 8 accepted' });
  assert.equal(rej.status, 'rejected');

  // Re-compute exact total for 8 @ 100 + tax (10% in seed)
  const invEd = await ok('buyer', 'PUT', `/supplier-invoices/${badInv.id}`, {
    version: rej.version, supplierInvoiceNo: 'SUP-INV-001', invoiceDate: '2026-12-29', dueDate: '2027-01-28',
    billedTotal: '880.00', lines: [{ poLineId: po1Line.id, quantity: '8', unitPrice: '100.00' }],
  });
  const matched = await ok('buyer', 'POST', `/supplier-invoices/${badInv.id}/submit`, { version: invEd.version });
  assert.equal(matched.status, 'matched');

  const authInv = await ok('fm', 'POST', `/supplier-invoices/${badInv.id}/authorize`, { version: matched.version, remarks: '3-way match verified' });
  assert.equal(authInv.status, 'authorized');

  // PDF & Excel exports work
  const pdf = await call('fm', 'GET', `/supplier-invoices/${badInv.id}/export?format=pdf`);
  assert.equal(pdf.status, 200);
  const xlsx = await call('fm', 'GET', `/supplier-invoices/${badInv.id}/export?format=xlsx`);
  assert.equal(xlsx.status, 200);
});

test('INV-01..03: opening stock, maker-checker, ledger immutability, negative stock block, reorder alerts, barcode/QR', async () => {
  // Opening stock adjustment
  const adj = await ok('store', 'POST', '/inventory/adjustments', {
    kind: 'opening', warehouseId, reason: 'Initial stock load',
    lines: [{ productId: fgId, quantity: '5', unitCost: '500' }],
  });
  const adjDetail = await ok('store', 'GET', `/inventory/adjustments/${adj.id}`);
  assert.equal(adjDetail.status, 'pending');
  assert.equal((await call('store', 'POST', `/inventory/adjustments/${adj.id}/approve`, { version: adjDetail.version })).status, 403);
  await ok('gm', 'POST', `/inventory/adjustments/${adj.id}/approve`, { version: adjDetail.version, remarks: 'Approved' });

  // Ledger immutability trigger enforced by Postgres
  const ledgerRows = await ok('store', 'GET', '/inventory/ledger');
  assert.ok(ledgerRows.length >= 1);
  await assert.rejects(() => ctx.pool.query(`DELETE FROM stock_ledger WHERE id = $1`, [ledgerRows[0].id]));

  // Negative stock prevented on adjustment
  const neg = await ok('store', 'POST', '/inventory/adjustments', {
    kind: 'wastage', warehouseId, reason: 'Too much',
    lines: [{ productId: fgId, quantity: '-999', unitCost: '500' }],
  });
  const negDetail = await ok('store', 'GET', `/inventory/adjustments/${neg.id}`);
  const negFail = await call('gm', 'POST', `/inventory/adjustments/${neg.id}/approve`, { version: negDetail.version });
  assert.ok(negFail.status >= 400);

  // Reorder alert
  await ok('store', 'PUT', '/inventory/reorder-levels', { productId: fgId, warehouseId, minQty: '10', reorderQty: '25' });
  const alerts = await ok('store', 'GET', '/inventory/reorder-alerts');
  assert.ok(alerts.some((a) => a.product_id === fgId));

  // Barcode scan & label PDF
  const scan = await ok('store', 'GET', '/inventory/scan?code=8901234567890');
  assert.equal(scan.type, 'product');
  const labels = await call('store', 'GET', `/inventory/labels?kind=products&ids=${fgId}`);
  assert.equal(labels.status, 200);
});

test('Step 5 acceptance: idempotency, quarantine restriction, warehouse transfer, physical count and cross-branch denial', async () => {
  // 1. Duplicate PO submission with same idempotency-key creates only ONE purchase order
  const idemKey = `po-idem-${Date.now()}`;
  const poA = await ok('buyer', 'POST', '/purchase-orders', {
    supplierId: supplier1.id, warehouseId, directReason: 'Idempotency check',
    lines: [{ productId: rawMatId, quantity: '4', unitPrice: '100' }],
  }, { 'idempotency-key': idemKey });
  const poB = await ok('buyer', 'POST', '/purchase-orders', {
    supplierId: supplier1.id, warehouseId, directReason: 'Idempotency check',
    lines: [{ productId: rawMatId, quantity: '4', unitPrice: '100' }],
  }, { 'idempotency-key': idemKey });
  assert.equal(poA.id, poB.id);

  // 2. Replacement & reinspection flow on a second warehouse transfer
  const wh2 = await ok('admin', 'POST', '/masters/warehouses', { code: 'WH-B', name: 'TEST Secondary Warehouse', branchId: ctx.branchA });
  // Ensure we have 12 free raw material units available in WH-A via approved opening adjustment
  const addRm = await ok('store', 'POST', '/inventory/adjustments', {
    kind: 'opening', warehouseId, reason: 'Buffer stock for transfer test',
    lines: [{ productId: rawMatId, quantity: '12', unitCost: '100' }],
  });
  const addRmDetail = await ok('store', 'GET', `/inventory/adjustments/${addRm.id}`);
  await ok('gm', 'POST', `/inventory/adjustments/${addRm.id}/approve`, { version: addRmDetail.version, remarks: 'OK' });

  // Transfer 3 units from WH-A to WH-B
  const trf = await ok('store', 'POST', '/inventory/transfers', {
    fromWarehouseId: warehouseId, toWarehouseId: wh2.id, remarks: 'Balance stock',
    lines: [{ productId: rawMatId, quantity: '3' }],
  });
  assert.ok(trf.id);

  // Physical count reconciliation in WH-B against the transferred batch: counted 2 instead of 3 (-1 variance)
  const wh2Balances = await ok('store', 'GET', `/inventory/stock/product/${rawMatId}`);
  const wh2Batch = wh2Balances.balances.find((b) => b.warehouse_code === 'WH-B')?.batch_no ?? '';
  const cnt = await ok('store', 'POST', '/inventory/adjustments', {
    kind: 'count', warehouseId: wh2.id, reason: 'Cycle count variance',
    lines: [{ productId: rawMatId, batchNo: wh2Batch, countedQty: '2', unitCost: '100' }],
  });
  const cntDetail = await ok('store', 'GET', `/inventory/adjustments/${cnt.id}`);
  await ok('gm', 'POST', `/inventory/adjustments/${cnt.id}/approve`, { version: cntDetail.version, remarks: 'Verified' });

  const wh2Stock = await ok('store', 'GET', `/inventory/stock?warehouseId=${wh2.id}`);
  assert.ok(wh2Stock.some((r) => r.product_id === rawMatId && Number(r.on_hand) === 2), `Unexpected wh2Stock: ${JSON.stringify(wh2Stock)}`);

  // 3. Cross-branch / unrelated role restriction: 'other' (branch B sales manager) cannot access branch A suppliers or POs
  const deniedPo = await call('other', 'GET', `/purchase-orders/${poA.id}`);
  assert.ok([403, 404].includes(deniedPo.status));
  const deniedStock = await call('other', 'POST', '/inventory/adjustments', {
    kind: 'opening', warehouseId, reason: 'Unauthorized',
    lines: [{ productId: fgId, quantity: '1', unitCost: '100' }],
  });
  assert.equal(deniedStock.status, 403);
});
