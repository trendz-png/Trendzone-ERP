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
    const newPw = `${ctx.password}-p3`;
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
  users.prod = await createUser('prod3@test.local', 'TEST Prod Mgr', ['production_manager']);
  users.worker = await createUser('worker3@test.local', 'TEST Worker', ['production_worker']);
  users.qc = await createUser('qc3@test.local', 'TEST QC Officer', ['quality_officer']);
  users.store = await createUser('store3@test.local', 'TEST Store Mgr', ['warehouse_manager']);

  const wh = await ok('admin', 'POST', '/masters/warehouses', { code: 'WH-MFG', name: 'TEST Factory WH', branchId: ctx.branchA });
  warehouseId = wh.id;
  unitCode = ctx.lookups.units[0].code;
  taxId = (await ok('admin', 'GET', '/masters/tax-categories'))[0].id;

  fgId = (await ok('admin', 'POST', '/masters/products', {
    sku: 'FG-MATTRESS-1', name: 'TEST Ortho Mattress', unitCode, taxCategoryId: taxId,
    retailPrice: '5000', wholesalePrice: '4000', dealerPrice: '3800',
  })).id;
  rmId = (await ok('admin', 'POST', '/masters/products', {
    sku: 'RM-FOAM-1', name: 'TEST Memory Foam', unitCode, taxCategoryId: taxId,
    retailPrice: '600', wholesalePrice: '500', dealerPrice: '480',
  })).id;
});

after(stop);

test('Phase 3 end-to-end: machines, approved BOM, work order, material issue/return, stages, Kanban/calendar, QC, rework, release & immutability', async () => {
  // 1. Machine & downtime
  const machine = await ok('prod', 'POST', '/machines', {
    code: 'MCH-CUT-1', name: 'TEST Cutting Table', department: 'Cutting', branchId: ctx.branchA,
    dailyCapacityUnits: '50', dailyCapacityMinutes: 480,
  });
  await ok('prod', 'POST', `/machines/${machine.id}/downtimes`, {
    kind: 'maintenance', startedAt: '2026-12-29T08:00:00Z', downtimeMinutes: 30, remarks: 'Blade calibration',
  });

  // 2. Approved sales order for 10 units
  const cust = await customer('sales', 'retail');
  const order = await newOrder('sales', cust.id, '10', { lines: [{ productId: fgId, quantity: '10' }] });
  await ok('sales', 'POST', `/sales-orders/${order.id}/attachments`, fileForm(Buffer.from('%PDF-1.4\nTEST'), 'po.pdf', { kind: 'customer_po' }));
  let latest = await getOrder('sales', order.id);
  await ok('sales', 'POST', `/sales-orders/${order.id}/submit`, { version: latest.version });
  latest = await getOrder('sales', order.id);
  assert.equal((await act('manager', latest, 'approve', 'Approved')).status, 201);

  // 3. Cannot create WO without an approved BOM
  const noBom = await call('prod', 'POST', '/work-orders', {
    source: 'sales_order', salesOrderId: order.id, productId: fgId, warehouseId, targetQty: '10',
  });
  assert.equal(noBom.status, 409);

  // 4. Create & approve BOM (1 FG = 2 RM)
  const bom = await ok('prod', 'POST', '/bom', {
    productId: fgId, components: [{ componentId: rmId, quantityPer: '2', wastePct: '0' }],
  });
  await ok('gm', 'POST', `/bom/${bom.id}/approve`);

  // 5. Load 25 RM opening stock
  const adj = await ok('store', 'POST', '/inventory/adjustments', {
    kind: 'opening', warehouseId, reason: 'Initial RM stock',
    lines: [{ productId: rmId, quantity: '25', unitCost: '500' }],
  });
  const adjD = await ok('store', 'GET', `/inventory/adjustments/${adj.id}`);
  await ok('gm', 'POST', `/inventory/adjustments/${adj.id}/approve`, { version: adjD.version });

  // 6. Create WO for 10 units linked to SO, maker-checker approval
  const wo = await ok('prod', 'POST', '/work-orders', {
    source: 'sales_order', salesOrderId: order.id, productId: fgId, warehouseId,
    targetQty: '10', priority: 'high', plannedStart: '2026-12-29', plannedEnd: '2027-01-05',
  });
  await ok('prod', 'POST', `/work-orders/${wo.id}/submit`, { version: wo.version });
  let woD = await ok('prod', 'GET', `/work-orders/${wo.id}`);
  assert.equal((await call('prod', 'POST', `/work-orders/${wo.id}/approve`, { version: woD.version })).status, 403);
  await ok('gm', 'POST', `/work-orders/${wo.id}/approve`, { version: woD.version });

  // 7. Reserve & issue 20 RM (negative stock blocked)
  await ok('prod', 'POST', `/work-orders/${wo.id}/reserve-materials`);
  const overIssue = await call('prod', 'POST', `/work-orders/${wo.id}/issue-material`, { componentId: rmId, quantity: '999' });
  assert.equal(overIssue.status, 400);
  const idem = `issue-${Date.now()}`;
  const iss1 = await ok('prod', 'POST', `/work-orders/${wo.id}/issue-material`, { componentId: rmId, quantity: '20' }, { 'idempotency-key': idem });
  const iss2 = await ok('prod', 'POST', `/work-orders/${wo.id}/issue-material`, { componentId: rmId, quantity: '20' }, { 'idempotency-key': idem });
  assert.equal(iss1.groupId, iss2.groupId);

  // Return 1 unused RM, record 1 wastage
  await ok('prod', 'POST', `/work-orders/${wo.id}/return-material`, { componentId: rmId, quantity: '1', remarks: 'Leftover' });
  await ok('prod', 'POST', `/work-orders/${wo.id}/wastage`, { componentId: rmId, quantity: '1', remarks: 'Cut scrap' });

  // 8. Complete all production stages with labour & overhead
  woD = await ok('prod', 'GET', `/work-orders/${wo.id}`);
  for (const s of woD.stages) {
    await ok('prod', 'PATCH', `/work-orders/${wo.id}/stages/${s.id}`, {
      status: 'completed', outputQty: '10', elapsedMinutes: 60, labourCost: '250', overheadCost: '150', machineId: machine.id,
    });
  }
  await ok('prod', 'POST', `/work-orders/${wo.id}/daily-logs`, {
    logDate: '2026-12-29', targetQty: '10', actualQty: '10', elapsedMinutes: 240, labourCost: '1000', overheadCost: '600',
  });

  // Kanban, calendar & dashboard live data
  const kanban = await ok('prod', 'GET', '/work-orders/kanban');
  assert.ok(kanban.some((l) => l.status === 'qc_pending' && l.items.some((i) => i.id === wo.id)));
  const cal = await ok('prod', 'GET', '/work-orders/calendar');
  assert.ok(cal.some((c) => c.id === wo.id));
  const dash = await ok('prod', 'GET', '/work-orders/dashboard');
  assert.equal(dash.totals.total_orders, 1);

  // 9. Product-specific QC checklist
  const checklist = await ok('qc', 'POST', '/qc-checklists', {
    productId: fgId, name: 'Ortho Mattress Final QC',
    items: [{ parameterName: 'Dimensions', specification: '72x36x6 in', isMandatory: true }, { parameterName: 'Stitching', specification: 'No loose thread', isMandatory: true }],
  });

  // 10. Final QC #1: 7 accepted, 2 rework, 1 rejected
  const qc1 = await ok('qc', 'POST', `/final-qc/work-orders/${wo.id}/inspect`, {
    checklistId: checklist.id, inspectedQty: '10', acceptedQty: '7', reworkQty: '2', rejectedQty: '1', scrapQty: '0',
    measurements: { length: '72in', height: '6in' }, defectSummary: '2 minor stitch pulls, 1 stain',
  });
  assert.equal(qc1.inspection.outcome, 'passed');
  assert.ok(qc1.reworkOrder);

  // 11. Complete rework -> repeat QC passes 2 units
  await ok('prod', 'POST', `/final-qc/rework/${qc1.reworkOrder.id}/complete`);
  const qc2 = await ok('qc', 'POST', `/final-qc/work-orders/${wo.id}/inspect`, {
    checklistId: checklist.id, reworkOfId: qc1.inspection.id,
    inspectedQty: '2', acceptedQty: '2', reworkQty: '0', rejectedQty: '0', scrapQty: '0',
    remarks: 'Rework passed repeat inspection',
  });
  assert.equal(qc2.inspection.outcome, 'passed');

  // 12. Release ONLY accepted units (7 + 2 = 9) to Finished Goods; block over-release
  const overRel = await call('qc', 'POST', '/final-qc/releases', { inspectionId: qc1.inspection.id, releasedQty: '10' });
  assert.equal(overRel.status, 400);
  const rel1 = await ok('qc', 'POST', '/final-qc/releases', { inspectionId: qc1.inspection.id, releasedQty: '7' });
  const rel2 = await ok('qc', 'POST', '/final-qc/releases', { inspectionId: qc2.inspection.id, releasedQty: '2' });
  assert.ok(rel1.id && rel2.id);

  // Check finished goods stock balance = 9
  const fgStock = await ok('store', 'GET', `/inventory/stock?productId=${fgId}&warehouseId=${warehouseId}`);
  assert.equal(Number(fgStock[0].on_hand), 9);

  // Immutability triggers on final_inspections & qc_releases
  await assert.rejects(() => ctx.pool.query(`DELETE FROM final_inspections WHERE id = $1`, [qc1.inspection.id]));
  await assert.rejects(() => ctx.pool.query(`DELETE FROM qc_releases WHERE id = $1`, [rel1.id]));

  // PDF & Excel exports
  assert.equal((await call('prod', 'GET', `/work-orders/${wo.id}/export?format=pdf`)).status, 200);
  assert.equal((await call('prod', 'GET', `/work-orders/${wo.id}/export?format=xlsx`)).status, 200);
  assert.equal((await call('qc', 'GET', `/final-qc/releases/${rel1.id}/export?format=pdf`)).status, 200);
  assert.equal((await call('qc', 'GET', `/final-qc/releases/${rel1.id}/export?format=xlsx`)).status, 200);
});
