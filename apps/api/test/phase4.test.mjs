import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { act, call, ctx, customer, fileForm, getOrder, newOrder, ok, signIn, start, stop, users, validateTax } from './harness.mjs';

let warehouseId;
let fgId;
let rmId;
let unitCode;
let taxId;

before(async () => {
  await start();
  await validateTax();

  const createUser = async (email, fullName, roles) => {
    const newPw = `${ctx.password}-p4`;
    await ok('admin', 'POST', '/admin/users', { email, fullName, temporaryPassword: ctx.password, roles, branchIds: [ctx.branchA] });
    const cookie = await signIn(email, ctx.password);
    const ch = await fetch(`${ctx.base}/api/auth/password`, {
      method: 'POST',
      headers: { 'x-requested-with': 'trendzone', 'content-type': 'application/json', cookie },
      body: JSON.stringify({ currentPassword: ctx.password, newPassword: newPw }),
    });
    assert.ok(ch.status < 300);
    return signIn(email, newPw);
  };
  users.prod = await createUser('prod4@test.local', 'TEST Prod Mgr', ['production_manager']);
  users.qc = await createUser('qc4@test.local', 'TEST QC Officer', ['quality_officer']);
  users.store = await createUser('store4@test.local', 'TEST Store Mgr', ['warehouse_manager']);
  users.disp = await createUser('disp4@test.local', 'TEST Dispatch Mgr', ['dispatch_manager']);
  users.fm = await createUser('fm4@test.local', 'TEST Finance Mgr', ['finance_manager']);

  warehouseId = (await ok('admin', 'POST', '/masters/warehouses', { code: 'WH-D4', name: 'TEST Dispatch WH', branchId: ctx.branchA })).id;
  unitCode = ctx.lookups.units[0].code;
  taxId = (await ok('admin', 'GET', '/masters/tax-categories'))[0].id;

  // Test-only inclusive price = ₹1,000 per unit (no hardcoded live tax rule)
  fgId = (await ok('admin', 'POST', '/masters/products', {
    sku: 'FG-COMFORT-10', name: 'TEST Comfort Unit', unitCode, taxCategoryId: taxId,
    retailPrice: '1000', wholesalePrice: '1000', dealerPrice: '1000',
  })).id;
  rmId = (await ok('admin', 'POST', '/masters/products', {
    sku: 'RM-PART-10', name: 'TEST Component', unitCode, taxCategoryId: taxId,
    retailPrice: '100', wholesalePrice: '100', dealerPrice: '100',
  })).id;
});

after(stop);

test('Phase 4 full order-to-cash: mixed stock, 9-unit block, rework release, split 6+4 pack/invoice/ship, POD, ₹4k+₹6k AR settlement & balanced GL', async () => {
  // 1. Approved BOM with route step
  const bom = await ok('prod', 'POST', '/bom', {
    productId: fgId, components: [{ componentId: rmId, quantityPer: '2', wastePct: '0' }],
  });
  await ok('prod', 'POST', `/bom/${bom.id}/routes`, { stageCode: 'assembly', stageName: 'Assembly & Check', department: 'Assembly', qcRequired: true });
  await ok('gm', 'POST', `/bom/${bom.id}/approve`);

  // Opening stock: 4 finished units + 12 raw components
  const openAdj = await ok('store', 'POST', '/inventory/adjustments', {
    kind: 'opening', warehouseId, reason: 'Section 7 mixed stock setup',
    lines: [
      { productId: fgId, quantity: '4', unitCost: '400' },
      { productId: rmId, quantity: '12', unitCost: '100' },
    ],
  });
  const openAdjD = await ok('store', 'GET', `/inventory/adjustments/${openAdj.id}`);
  await ok('gm', 'POST', `/inventory/adjustments/${openAdj.id}/approve`, { version: openAdjD.version });

  // Approve SO for 10 units @ ₹1,000 inclusive
  const cust = await customer('sales', 'retail');
  await ok('manager', 'PATCH', `/customers/${cust.id}`, { creditLimit: '50000' });
  const order = await newOrder('sales', cust.id, '10', { priceMode: 'inclusive', lines: [{ productId: fgId, quantity: '10' }] });
  await ok('sales', 'POST', `/sales-orders/${order.id}/attachments`, fileForm(Buffer.from('%PDF-1.4\nPO'), 'po.pdf', { kind: 'customer_po' }));
  let latest = await getOrder('sales', order.id);
  await ok('sales', 'POST', `/sales-orders/${order.id}/submit`, { version: latest.version });
  latest = await getOrder('sales', order.id);
  assert.equal((await act('manager', latest, 'approve', 'Approved mixed-stock test')).status, 201);
  const soLineId = latest.lines[0].id;

  // Manufacture 6 units
  const wo = await ok('prod', 'POST', '/work-orders', {
    source: 'sales_order', salesOrderId: order.id, salesOrderLineId: soLineId,
    productId: fgId, warehouseId, targetQty: '6',
  });
  await ok('prod', 'POST', `/work-orders/${wo.id}/submit`, { version: wo.version });
  let woD = await ok('prod', 'GET', `/work-orders/${wo.id}`);
  await ok('gm', 'POST', `/work-orders/${wo.id}/approve`, { version: woD.version });
  await ok('prod', 'POST', `/work-orders/${wo.id}/issue-material`, { componentId: rmId, quantity: '12' });
  await ok('prod', 'POST', `/work-orders/${wo.id}/send-to-qc`, { completedQty: '6' });

  // Final QC #1: 5 accepted, 1 rework + multipart PNG photo upload
  const qc1 = await ok('qc', 'POST', `/final-qc/work-orders/${wo.id}/inspect`, {
    inspectedQty: '6', acceptedQty: '5', reworkQty: '1', rejectedQty: '0', scrapQty: '0',
  });
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const photo = await ok('qc', 'POST', `/final-qc/inspections/${qc1.inspection.id}/photos`, fileForm(pngHeader, 'inspect.png'));
  const dlPhoto = await call('qc', 'GET', `/final-qc/files/${photo.id}`);
  assert.equal(dlPhoto.status, 200);

  // Release 5 manufactured units -> 4 opening + 5 released = 9 eligible
  await ok('qc', 'POST', '/final-qc/releases', { inspectionId: qc1.inspection.id, releasedQty: '5' });

  // Attempt to pack 10 with only 9 eligible MUST be rejected!
  const pack10Fail = await call('disp', 'POST', '/dispatch/packing-lists', {
    salesOrderId: order.id, warehouseId, lines: [{ salesOrderLineId: soLineId, quantity: '10' }],
  });
  assert.equal(pack10Fail.status, 409);

  // Rework unit passes repeat QC & release the 10th unit
  await ok('prod', 'POST', `/final-qc/rework/${qc1.reworkOrder.id}/complete`);
  const qc2 = await ok('qc', 'POST', `/final-qc/work-orders/${wo.id}/inspect`, {
    reworkOfId: qc1.inspection.id, inspectedQty: '1', acceptedQty: '1', reworkQty: '0', rejectedQty: '0', scrapQty: '0',
  });
  await ok('qc', 'POST', '/final-qc/releases', { inspectionId: qc2.inspection.id, releasedQty: '1' });

  // Shipment 1: pack, invoice (₹6,000), release 6 (idempotency replay safe)
  const pl1 = await ok('disp', 'POST', '/dispatch/packing-lists', {
    salesOrderId: order.id, warehouseId, lines: [{ salesOrderLineId: soLineId, quantity: '6' }],
  });
  const shpKey = `shp1-${Date.now()}`;
  const shp1 = await ok('disp', 'POST', '/dispatch/shipments', { packingListId: pl1.id, transporter: 'TEST Cargo', vehicleNo: 'TN01AB1234' }, { 'idempotency-key': shpKey });
  const shp1Replay = await ok('disp', 'POST', '/dispatch/shipments', { packingListId: pl1.id, transporter: 'TEST Cargo', vehicleNo: 'TN01AB1234' }, { 'idempotency-key': shpKey });
  assert.equal(shp1.id, shp1Replay.id);
  const inv1 = await ok('fm', 'POST', '/finance/sales-invoices', {
    invoiceType: 'tax_invoice', salesOrderId: order.id, dueDate: '2027-01-31',
    lines: [{ salesOrderLineId: soLineId, quantity: '6', unitPrice: '1000.00' }],
  });
  assert.equal(Number(inv1.total), 6000);

  // Shipment 2: pack, invoice (₹4,000), release 4
  const pl2 = await ok('disp', 'POST', '/dispatch/packing-lists', {
    salesOrderId: order.id, warehouseId, lines: [{ salesOrderLineId: soLineId, quantity: '4' }],
  });
  const shp2 = await ok('disp', 'POST', '/dispatch/shipments', { packingListId: pl2.id, transporter: 'TEST Cargo' });
  const inv2 = await ok('fm', 'POST', '/finance/sales-invoices', {
    invoiceType: 'tax_invoice', salesOrderId: order.id, dueDate: '2027-01-31',
    lines: [{ salesOrderLineId: soLineId, quantity: '4', unitPrice: '1000.00' }],
  });
  assert.equal(Number(inv2.total), 4000);

  // Upload POD PDF to both shipments & record delivery
  for (const shp of [shp1, shp2]) {
    await ok('disp', 'POST', `/dispatch/shipments/${shp.id}/attempts`, { status: 'delivered', recipientName: 'Customer Desk' });
    await ok('disp', 'POST', `/dispatch/shipments/${shp.id}/pod`, fileForm(Buffer.from('%PDF-1.4\nPOD'), 'pod.pdf'));
  }

  // Delivery challan & e-way bill info PDF export
  assert.equal((await call('disp', 'GET', `/dispatch/shipments/${shp1.id}/export?doc=delivery_challan&format=pdf`)).status, 200);
  assert.equal((await call('disp', 'GET', `/dispatch/shipments/${shp1.id}/export?doc=eway_bill_info&format=pdf`)).status, 200);

  // Collect ₹4,000 and allocate to invoice 1 -> ₹2,000 due on inv1, ₹4,000 due on inv2, total ₹6,000
  const rct1 = await ok('fm', 'POST', '/finance/receipts', {
    customerId: cust.id, branchId: ctx.branchA, paymentMode: 'bank_transfer', referenceNo: 'UTR-1', amount: '4000.00',
  });
  await ok('fm', 'POST', `/finance/receipts/${rct1.id}/allocate`, { salesInvoiceId: inv1.id, amount: '4000.00' });
  const summaryMid = await ok('fm', 'GET', '/finance/reports/summary');
  assert.equal(Number(summaryMid.receivablesOutstanding), 6000);

  // Collect ₹6,000 (with idempotency replay!) and settle both invoices
  const rKey = `rct2-${Date.now()}`;
  const rct2 = await ok('fm', 'POST', '/finance/receipts', {
    customerId: cust.id, branchId: ctx.branchA, paymentMode: 'upi', referenceNo: 'UTR-2', amount: '6000.00',
  }, { 'idempotency-key': rKey });
  const rct2Replay = await ok('fm', 'POST', '/finance/receipts', {
    customerId: cust.id, branchId: ctx.branchA, paymentMode: 'upi', referenceNo: 'UTR-2', amount: '6000.00',
  }, { 'idempotency-key': rKey });
  assert.equal(rct2.id, rct2Replay.id);
  await ok('fm', 'POST', `/finance/receipts/${rct2.id}/allocate`, { salesInvoiceId: inv1.id, amount: '2000.00' });
  await ok('fm', 'POST', `/finance/receipts/${rct2.id}/allocate`, { salesInvoiceId: inv2.id, amount: '4000.00' });

  // Verify ₹0 outstanding & BALANCED double-entry Trial Balance!
  const summaryFinal = await ok('fm', 'GET', '/finance/reports/summary');
  assert.equal(Number(summaryFinal.receivablesOutstanding), 0);
  const totalDr = summaryFinal.trialBalance.reduce((s, r) => s + Number(r.debit), 0);
  const totalCr = summaryFinal.trialBalance.reduce((s, r) => s + Number(r.credit), 0);
  assert.equal(totalDr.toFixed(2), totalCr.toFixed(2));

  // Verify Trial Balance PDF & Excel exports
  assert.equal((await call('fm', 'GET', '/finance/reports/trial-balance/export?format=xlsx')).status, 200);
  assert.equal((await call('fm', 'GET', '/finance/reports/trial-balance/export?format=pdf')).status, 200);

  // FIN-08: prepare integration queue item (local only, no live gov call)
  const intLog = await ok('fm', 'POST', '/finance/integrations', { provider: 'einvoice', entityType: 'sales_invoice', entityId: inv1.id });
  assert.equal(intLog.status, 'prepared');
});
