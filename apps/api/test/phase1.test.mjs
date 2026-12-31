import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const require = createRequire(import.meta.url);
let pg, app, pool, base, dir, totp;
const users = {};
let lookups, products, branchA;

const freePort = () => new Promise((resolve) => {
  const server = createServer().listen(0, () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

async function call(who, method, path, body, headers = {}) {
  const form = body instanceof FormData;
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      'x-requested-with': 'trendzone',
      ...(body && !form ? { 'content-type': 'application/json' } : {}),
      ...(who ? { cookie: users[who] } : {}),
      ...headers,
    },
    body: form ? body : body && JSON.stringify(body),
  });
  const data = response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function ok(...args) {
  const result = await call(...args);
  assert.ok(result.status < 300, `${args[1]} ${args[2]} -> ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trendz-test-'));
  const port = await freePort();
  pg = new EmbeddedPostgres({
    databaseDir: join(dir, 'pg'), port, user: 'test', password: 'test', persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('test');
  process.env.DATABASE_URL = `postgres://test:test@localhost:${port}/test`;
  process.env.STORAGE_DIR = join(dir, 'files');
  process.env.REQUIRE_VALIDATED_TAX = 'true';

  await require('../dist/migrate').migrate();
  const { seed, DEV_PASSWORD } = require('../dist/seed');
  await seed();
  ({ pool } = require('../dist/common/db'));
  ({ totp } = require('../dist/common/crypto'));
  app = await require('../dist/app').createApp();
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;

  for (const name of ['admin', 'manager', 'sales', 'sales2', 'other', 'gm', 'accounts']) {
    const login = await call(undefined, 'POST', '/auth/login', { email: `${name}@test.local`, password: DEV_PASSWORD });
    assert.equal(login.status, 201);
    users[name] = login.cookie;
  }
  lookups = await ok('admin', 'GET', '/masters/lookups');
  branchA = lookups.branches.find((b) => b.code === 'TEST-A').id;
  products = await ok('sales', 'GET', '/masters/products');
});

after(async () => {
  await app?.close();
  await pool?.end();
  await pg?.stop();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const customer = (who, channel = 'retail', extra = {}) =>
  ok(who, 'POST', '/customers', { name: `TEST ${channel} customer`, channel, branchId: branchA, ...extra });
const terms = { dueDate: '2027-02-01', paymentTerms: 'TEST 30 days', deliveryAddress: 'TEST address' };
const newOrder = (who, customerId, quantity = '10', extra = {}, headers) =>
  ok(who, 'POST', '/sales-orders', { customerId, priceMode: 'exclusive', ...terms, lines: [{ productId: products[0].id, quantity }], ...extra }, headers);
const getOrder = (who, id) => ok(who, 'GET', `/sales-orders/${id}`);
const act = (who, order, action, remarks) => call(who, 'POST', `/sales-orders/${order.id}/${action}`, { version: order.version, remarks });

test('rejects anonymous, forged-origin and unauthorised requests', async () => {
  assert.equal((await call(undefined, 'GET', '/sales-orders')).status, 401);
  const noHeader = await fetch(`${base}/api/customers`, { method: 'POST', headers: { cookie: users.sales } });
  assert.equal(noHeader.status, 403);
  assert.equal((await call('sales', 'GET', '/admin/users')).status, 403);
  assert.equal((await call('accounts', 'POST', '/customers', { name: 'x', channel: 'retail', branchId: branchA })).status, 403);
});

test('tax rates must be validated before an order can be submitted', async () => {
  const c = await customer('sales');
  const { id } = await newOrder('sales', c.id);
  let order = await getOrder('sales', id);
  assert.equal(order.actions.submit.allowed, false);
  assert.match(order.actions.submit.reason, /not been validated/);
  assert.equal((await act('sales', order, 'submit')).status, 403);
  const [tax] = await ok('accounts', 'GET', '/masters/tax-categories');
  await ok('accounts', 'PATCH', `/masters/tax-categories/${tax.id}/validation`, { validated: true });
  order = await getOrder('sales', id);
  assert.equal(order.actions.submit.allowed, true);
});

test('captures each channel with its price list and a unique number, even concurrently', async () => {
  const expected = { retail: '500.00', online: '500.00', corporate: '450.00', distributor: '450.00', dealer: '400.00', franchise: '400.00' };
  const customers = await Promise.all(Object.keys(expected).map((channel) => customer('sales', channel)));
  const created = await Promise.all(customers.map((c) => newOrder('sales', c.id)));
  assert.equal(new Set(created.map((o) => o.number)).size, 6);
  for (const [index, channel] of Object.keys(expected).entries()) {
    const order = await getOrder('sales', created[index].id);
    assert.match(order.number, /^SO-\d{4}-\d{6}$/);
    assert.equal(order.channel, channel);
    assert.equal(order.lines[0].unit_price, expected[channel]);
  }
});

test('calculates exclusive and inclusive tax with decimals and rejects bad quantities', async () => {
  const c = await customer('sales');
  const exclusive = await newOrder('sales', c.id, '3', { lines: [{ productId: products[0].id, quantity: '3', discountPct: '2.5' }] });
  const a = await getOrder('sales', exclusive.id);
  assert.deepEqual([a.subtotal, a.tax_total, a.total], ['1462.50', '146.25', '1608.75']);
  const inclusive = await newOrder('sales', c.id, '1', { priceMode: 'inclusive' });
  const b = await getOrder('sales', inclusive.id);
  assert.deepEqual([b.subtotal, b.tax_total, b.total], ['454.55', '45.45', '500.00']);
  for (const lines of [[], [{ productId: products[0].id, quantity: '0' }], [{ productId: products[0].id, quantity: '-1' }]]) {
    const bad = await call('sales', 'POST', '/sales-orders', { customerId: c.id, priceMode: 'exclusive', ...terms, lines });
    assert.equal(bad.status, 400);
  }
});

test('a repeated submission with the same key creates one order', async () => {
  const c = await customer('sales');
  const key = { 'idempotency-key': 'double-click-1' };
  const [first, second] = await Promise.all([newOrder('sales', c.id, '2', {}, key), newOrder('sales', c.id, '2', {}, key)]);
  assert.equal(first.id, second.id);
});

test('lead to quotation to approved order, with PO attachment, timeline, audit and notifications', async () => {
  const lead = await ok('sales', 'POST', '/leads', { name: 'TEST enquiry', channel: 'corporate', branchId: branchA });
  await ok('sales', 'POST', `/leads/${lead.id}/activities`, { kind: 'follow_up', body: 'Call back', dueOn: '2027-01-05' });
  const { customerId } = await ok('sales', 'POST', `/leads/${lead.id}/convert`);
  assert.equal((await call('sales', 'POST', `/leads/${lead.id}/convert`)).status, 400);

  const quote = await ok('sales', 'POST', '/quotations', {
    customerId, leadId: lead.id, validUntil: '2027-01-31', priceMode: 'exclusive',
    lines: [{ productId: products[0].id, quantity: '10' }, { productId: products[1].id, quantity: '2' }],
  });
  assert.equal((await call('sales', 'POST', '/sales-orders', { quotationId: quote.id, ...terms })).status, 400);
  await ok('sales', 'POST', `/quotations/${quote.id}/status`, { status: 'sent' });
  await ok('sales', 'POST', `/quotations/${quote.id}/status`, { status: 'accepted' });
  const created = await ok('sales', 'POST', '/sales-orders', { quotationId: quote.id, ...terms, customerPoNumber: 'PO-TEST-458' });
  assert.equal((await call('sales', 'POST', '/sales-orders', { quotationId: quote.id, ...terms })).status, 400);

  const pdf = Buffer.from('%PDF-1.4 test purchase order');
  const upload = (content, name) => {
    const form = new FormData();
    form.append('kind', 'customer_po');
    form.append('file', new Blob([content]), name);
    return call('sales', 'POST', `/sales-orders/${created.id}/attachments`, form);
  };
  assert.equal((await upload(Buffer.from('<script>'), 'po.pdf')).status, 400);
  assert.equal((await upload(pdf, 'po.pdf')).status, 201);

  let order = await getOrder('sales', created.id);
  assert.equal(order.total, '20790.00', 'corporate channel uses wholesale prices');
  assert.equal(order.customer_po_number, 'PO-TEST-458');
  const file = await call('sales', 'GET', `/sales-orders/${order.id}/attachments/${order.attachments[0].id}`);
  assert.deepEqual(file.data, pdf);
  assert.equal((await call('other', 'GET', `/sales-orders/${order.id}/attachments/${order.attachments[0].id}`)).status, 404);

  assert.equal((await act('sales', order, 'submit')).status, 201);
  assert.equal((await act('sales', order, 'submit')).status, 409, 'stale version');
  order = await getOrder('manager', created.id);
  assert.equal(order.actions.approve.allowed, true);
  assert.ok((await ok('manager', 'GET', '/notifications')).some((n) => n.title.includes(order.number)));
  assert.ok((await ok('manager', 'GET', '/sales-orders/approval-queue')).some((o) => o.id === order.id));
  assert.equal((await act('manager', order, 'approve')).status, 201);

  order = await getOrder('sales', created.id);
  assert.equal(order.status, 'approved');
  assert.equal(order.fulfilment_status, 'awaiting_availability_check');
  assert.equal(order.financial_status, 'open');
  assert.deepEqual(order.events.map((e) => e.stage), ['Captured', 'Document attached', 'Submitted for approval', 'Approved']);
  const trail = await ok('admin', 'GET', `/admin/audit?entityId=${order.id}`);
  assert.ok(['sales_orders.create', 'sales_orders.submit', 'sales_orders.approve'].every((a) => trail.some((t) => t.action === a)));
  await assert.rejects(pool.query('DELETE FROM audit_events'), /immutable/);
  await assert.rejects(pool.query('UPDATE order_events SET stage = $1', ['x']), /immutable/);
});

test('enforces maker-checker, approval limits and rejection rework', async () => {
  const c = await customer('manager');
  const own = await newOrder('manager', c.id);
  let order = await getOrder('manager', own.id);
  await act('manager', order, 'submit');
  order = await getOrder('manager', own.id);
  assert.match(order.actions.approve.reason, /created or submitted/);
  assert.equal((await act('manager', order, 'approve')).status, 403);
  assert.equal((await act('gm', order, 'approve')).status, 201);

  const s = await customer('sales');
  const discounted = await newOrder('sales', s.id, '1', { lines: [{ productId: products[0].id, quantity: '1', unitPrice: '400.00' }] });
  order = await getOrder('sales', discounted.id);
  await act('sales', order, 'submit');
  order = await getOrder('manager', discounted.id);
  assert.match(order.actions.approve.reason, /20\.00%/);
  assert.equal((await act('manager', order, 'approve')).status, 403);
  assert.equal((await act('manager', order, 'reject')).status, 400, 'reason required');
  assert.equal((await act('gm', order, 'reject', 'Price too low')).status, 201);

  order = await getOrder('sales', discounted.id);
  const lineId = order.lines[0].id;
  await ok('sales', 'PUT', `/sales-orders/${order.id}`, {
    version: order.version, priceMode: 'exclusive', ...terms, lines: [{ id: lineId, productId: products[0].id, quantity: '1' }],
  });
  order = await getOrder('sales', order.id);
  assert.equal(order.status, 'draft');
  assert.equal(order.lines[0].id, lineId, 'line ID stays stable');
});

test('concurrent approvals cannot exceed the customer credit limit', async () => {
  const c = await customer('manager', 'retail', { creditLimit: '8000' });
  const orders = [];
  for (let i = 0; i < 2; i += 1) {
    const { id } = await newOrder('manager', c.id);
    orders.push(await getOrder('manager', id));
  }
  for (const order of orders) assert.equal((await act('manager', order, 'submit')).status, 201);
  const submitted = await Promise.all(orders.map((o) => getOrder('gm', o.id)));
  const results = await Promise.all(submitted.map((o) => act('gm', o, 'approve')));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 403]);
  assert.match(results.find((r) => r.status === 403).data.message, /Credit limit exceeded/);
});

test('isolates records by owner and branch, including search and totals', async () => {
  const c = await customer('sales', 'retail', {});
  const { id, number } = await newOrder('sales', c.id);
  for (const outsider of ['sales2', 'other']) {
    assert.equal((await call(outsider, 'GET', `/sales-orders/${id}`)).status, 404);
    assert.equal((await call(outsider, 'GET', `/customers/${c.id}`)).status, 404);
    assert.ok(!(await ok(outsider, 'GET', '/sales-orders')).some((o) => o.id === id));
    assert.deepEqual(await ok(outsider, 'GET', `/search?q=${number}`), []);
    assert.deepEqual((await ok(outsider, 'GET', '/dashboard')).ordersByStatus, []);
  }
  assert.ok((await ok('manager', 'GET', '/sales-orders')).some((o) => o.id === id));
  assert.equal((await call('sales', 'POST', '/customers', { name: 'x', channel: 'retail', branchId: lookups.branches.find((b) => b.code === 'TEST-B').id })).status, 403);
  assert.equal((await call('sales', 'POST', '/customers', { name: 'x', channel: 'retail', branchId: branchA, creditLimit: '1' })).status, 400);
});

test('MFA, temporary passwords and lockout', async () => {
  const password = 'Temporary-Passw0rd!';
  await ok('admin', 'POST', '/admin/users', { email: 'new@test.local', fullName: 'TEST New', temporaryPassword: password, roles: ['sales_executive'], branchIds: [branchA] });
  const login = (body) => call(undefined, 'POST', '/auth/login', { email: 'new@test.local', password, ...body });
  users.fresh = (await login({})).cookie;
  assert.equal((await call('fresh', 'GET', '/customers')).status, 403, 'must change password first');
  await ok('fresh', 'POST', '/auth/password', { currentPassword: password, newPassword: 'A-different-Passw0rd!' });
  await ok('fresh', 'GET', '/customers');

  const { secret } = await ok('fresh', 'POST', '/auth/mfa/setup');
  const step = Math.floor(Date.now() / 30_000);
  await ok('fresh', 'POST', '/auth/mfa/enable', { otp: totp(secret, step - 1) });
  const changed = { password: 'A-different-Passw0rd!' };
  assert.equal((await login(changed)).data.mfaRequired, true);
  assert.equal((await login({ ...changed, otp: totp(secret, step) })).status, 201);
  assert.equal((await login({ ...changed, otp: totp(secret, step) })).status, 401, 'code cannot be replayed');

  for (let i = 0; i < 5; i += 1) await login({ password: 'wrong' });
  assert.equal((await login({ ...changed, otp: totp(secret, step + 1) })).status, 401, 'locked');
});
