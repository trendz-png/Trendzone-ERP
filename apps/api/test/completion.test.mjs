import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  act, call, ctx, customer, fileForm, getOrder, newOrder, ok, require, signIn, start, stop, terms, users, validateTax,
} from './harness.mjs';

before(async () => {
  await start();
  await validateTax();
});
after(stop);

const readXlsx = async (buffer) => {
  const { readSheet } = await import('read-excel-file/node');
  return readSheet(buffer);
};
const pdfText = async (buffer) => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(buffer), verbosity: 0 }).promise;
  let text = '';
  for (let page = 1; page <= pdf.numPages; page += 1) {
    text += (await (await pdf.getPage(page)).getTextContent()).items.map((item) => item.str).join(' ');
  }
  return text;
};

const submitted = async (who, quantity, extra) => {
  const c = await customer(who);
  const { id } = await newOrder(who, c.id, quantity, extra);
  assert.equal((await act(who, await getOrder(who, id), 'submit')).status, 201);
  return id;
};

test('quotation revisions, PDF and Excel totals, and preserved values on conversion', async () => {
  const [cushion, mattress] = ctx.products;
  const c = await customer('sales', 'dealer');
  const quote = await ok('sales', 'POST', '/quotations', {
    customerId: c.id, validUntil: '2027-01-31', priceMode: 'exclusive', lines: [{ productId: cushion.id, quantity: '2' }],
  });
  const first = await ok('sales', 'GET', `/quotations/${quote.id}`);
  const revision = {
    revision: 1, validUntil: '2027-02-15', priceMode: 'exclusive', terms: 'TEST revised terms',
    lines: [{ id: first.lines[0].id, productId: cushion.id, quantity: '3', discountPct: '5' }, { productId: mattress.id, quantity: '1' }],
  };
  await ok('sales', 'PUT', `/quotations/${quote.id}`, revision);
  assert.equal((await call('sales', 'PUT', `/quotations/${quote.id}`, revision)).status, 409, 'stale revision');

  const revised = await ok('sales', 'GET', `/quotations/${quote.id}`);
  assert.equal(revised.revision, 2);
  assert.equal(revised.lines[0].id, first.lines[0].id);
  assert.deepEqual([revised.subtotal, revised.tax_total, revised.total], ['7940.00', '794.00', '8734.00']);
  assert.equal(revised.revisions[0].snapshot.total, '880.00', 'earlier revision is retained');

  // Executives hold no export grant in the seeded roles.
  assert.equal((await call('sales', 'GET', `/quotations/${quote.id}/export?format=pdf`)).status, 403);
  const pdf = await ok('manager', 'GET', `/quotations/${quote.id}/export?format=pdf`);
  const text = await pdfText(pdf);
  for (const expected of [quote.number, '7940.00', '794.00', 'INR 8734.00', 'TEST revised terms']) assert.ok(text.includes(expected), expected);
  const sheet = await readXlsx(await ok('manager', 'GET', `/quotations/${quote.id}/export?format=xlsx`));
  assert.deepEqual(sheet.find((row) => row[5] === 'Total').slice(6), [7940, 794, 8734]);

  await ok('sales', 'POST', `/quotations/${quote.id}/status`, { status: 'sent' });
  await ok('sales', 'POST', `/quotations/${quote.id}/status`, { status: 'accepted' });
  assert.equal((await call('sales', 'PUT', `/quotations/${quote.id}`, { ...revision, revision: 2 })).status, 400);

  // A later price change must not reach the accepted quotation or its order.
  await ok('admin', 'PATCH', `/masters/products/${cushion.id}`, productBody(cushion, { dealerPrice: '999.00' }));
  const key = { 'idempotency-key': 'convert-once' };
  const order = await ok('sales', 'POST', '/sales-orders', { quotationId: quote.id, ...terms }, key);
  assert.equal((await ok('sales', 'POST', '/sales-orders', { quotationId: quote.id, ...terms }, key)).id, order.id, 'retry is the same order');
  const again = await call('sales', 'POST', '/sales-orders', { quotationId: quote.id, ...terms });
  assert.equal(again.status, 400);
  assert.match(again.data.message, new RegExp(order.number));
  const saved = await getOrder('sales', order.id);
  assert.equal(saved.total, '8734.00');
  assert.equal(saved.quotation_revision, 2);
  assert.equal(saved.lines[0].unit_price, '400.00');

  const product = await ok('admin', 'GET', `/masters/products/${cushion.id}`);
  assert.equal(product.priceHistory[0].dealer_price, '400.00');
  const exported = await readXlsx(await ok('manager', 'GET', '/sales-orders/export'));
  assert.ok(exported.some((row) => row[0] === order.number && row[6] === 8734));
  await ok('admin', 'PATCH', `/masters/products/${cushion.id}`, productBody(cushion));
});

function productBody(product, extra = {}) {
  return {
    sku: product.sku, name: product.name, taxCategoryId: product.tax_category_id, unitCode: product.unit_code,
    retailPrice: product.retail_price, wholesalePrice: product.wholesale_price, dealerPrice: product.dealer_price, ...extra,
  };
}

test('multi-level approval needs distinct independent approvers and hands off exactly once', async () => {
  await ok('admin', 'PUT', '/admin/approval-steps', { stepNo: 1, name: 'Sales review', roleCode: 'sales_manager', requiresFullAuthority: false });
  await ok('admin', 'PUT', '/admin/approval-steps', { stepNo: 2, name: 'High value', roleCode: 'general_manager', minAmount: '5000' });
  try {
    const id = await submitted('sales', '20');
    let order = await getOrder('gm', id);
    assert.deepEqual(order.approvalSteps.map((s) => s.name), ['Sales review', 'High value']);
    assert.match(order.actions.approve.reason, /sales manager role/);

    const stale = await getOrder('manager', id);
    assert.equal((await act('manager', stale, 'approve')).status, 201);
    assert.equal((await act('manager', stale, 'approve')).status, 409, 'duplicate approval is stale');
    order = await getOrder('manager', id);
    assert.equal(order.status, 'submitted');
    assert.equal(order.handoff, null);
    assert.equal(order.actions.approve.allowed, false);

    order = await getOrder('gm', id);
    assert.equal((await act('gm', order, 'approve')).status, 201);
    order = await getOrder('sales', id);
    assert.equal(order.status, 'approved');
    assert.equal(order.approvals.length, 2);
    assert.equal(order.handoff.status, 'awaiting_availability_check');
    assert.equal(order.handoff.lines[0].lineId, order.lines[0].id);
    assert.equal((await ctx.pool.query('SELECT count(*)::int AS n FROM fulfilment_handoffs WHERE sales_order_id = $1', [id])).rows[0].n, 1);
    await assert.rejects(ctx.pool.query('DELETE FROM order_approvals'), /immutable/);

    assert.equal((await act('manager', await getOrder('manager', id), 'cancel', 'TEST cancelled')).status, 201);
    order = await getOrder('sales', id);
    assert.equal(order.handoff.status, 'cancelled');
    assert.equal(order.lines[0].pending_quantity, '0');
  } finally {
    await ok('admin', 'DELETE', '/admin/approval-steps/1');
    await ok('admin', 'DELETE', '/admin/approval-steps/2');
  }
});

test('rejection, revision and resubmission keep history; changed terms need a fresh review', async () => {
  const id = await submitted('sales', '2');
  let order = await getOrder('manager', id);
  assert.equal((await act('manager', order, 'reject', 'TEST fix quantity')).status, 201);
  order = await getOrder('sales', id);
  const edit = (quantity) => ok('sales', 'PUT', `/sales-orders/${id}`, {
    version: order.version, priceMode: 'exclusive', ...terms, lines: [{ id: order.lines[0].id, productId: order.lines[0].product_id, quantity }],
  });
  await edit('3');
  order = await getOrder('sales', id);
  await act('sales', order, 'submit');
  const reviewed = await getOrder('manager', id);

  order = await getOrder('sales', id);
  await edit('4');
  assert.equal((await act('manager', reviewed, 'approve')).status, 409, 'approver saw superseded terms');
  order = await getOrder('sales', id);
  assert.equal(order.status, 'draft');
  await act('sales', order, 'submit');
  assert.equal((await act('manager', await getOrder('manager', id), 'approve')).status, 201);

  order = await getOrder('sales', id);
  assert.equal(order.revision, 3);
  assert.deepEqual(order.revisions.map((r) => r.snapshot.lines[0].quantity).map(Number), [4, 3, 2]);
  assert.ok(order.events.some((e) => e.stage === 'Rejected' && e.remarks === 'TEST fix quantity'));
  assert.deepEqual(order.approvals.map((a) => a.decision), ['rejected', 'approved']);
});

test('denies approval by the creator, submitter or reviser, and unauthorised access to records and files', async () => {
  const c = await customer('sales');
  const { id } = await newOrder('sales', c.id);
  let order = await getOrder('manager', id);
  await ok('manager', 'PUT', `/sales-orders/${id}`, {
    version: order.version, priceMode: 'exclusive', ...terms, lines: [{ id: order.lines[0].id, productId: order.lines[0].product_id, quantity: '2' }],
  });
  await act('sales', await getOrder('sales', id), 'submit');
  order = await getOrder('manager', id);
  assert.match(order.actions.approve.reason, /last revised/);
  assert.equal((await act('manager', order, 'approve')).status, 403);

  // Reassignment never changes who created the order.
  const me = await ok('sales2', 'GET', '/auth/me');
  await ok('manager', 'PATCH', `/sales-orders/${id}/owner`, { ownerId: me.id });
  assert.equal((await getOrder('manager', id)).created_by, order.created_by);

  assert.equal((await call('sales', 'POST', `/sales-orders/${id}/attachments`, fileForm('%PDF-1.4 x', 'po.pdf', { kind: 'customer_po' }))).status, 404,
    'the former owner no longer sees the order');
  await ok('sales2', 'POST', `/sales-orders/${id}/attachments`, fileForm('%PDF-1.4 x', 'po.pdf', { kind: 'customer_po' }));
  const file = (await getOrder('sales2', id)).attachments[0].id;
  for (const outsider of ['sales', 'other']) {
    assert.equal((await call(outsider, 'GET', `/sales-orders/${id}/attachments/${file}`)).status, 404);
  }
  assert.equal((await call(undefined, 'GET', `/sales-orders/${id}/attachments/${file}`)).status, 401);
  assert.equal((await call('sales', 'PATCH', `/customers/${c.id}`, { creditLimit: '999999' })).status, 400, 'no self-service credit override');
  assert.ok((await ok('admin', 'GET', '/admin/audit?outcome=denied')).some((e) => e.action === 'sales_orders.approve'));
});

test('assignment gives view access; comments are immutable', async () => {
  const c = await customer('sales');
  const { id } = await newOrder('sales', c.id);
  const sales2 = await ok('sales2', 'GET', '/auth/me');
  assert.equal((await call('sales', 'POST', `/sales-orders/${id}/assignments`, { userId: sales2.id, duty: 'x' })).status, 403);
  const { id: assignment } = await ok('manager', 'POST', `/sales-orders/${id}/assignments`, { userId: sales2.id, duty: 'TEST follow-up' });
  await ok('sales2', 'POST', `/sales-orders/${id}/comments`, { body: 'TEST comment' });
  const order = await getOrder('sales2', id);
  assert.equal(order.comments[0].body, 'TEST comment');
  assert.equal(order.actions.edit.allowed, false);
  assert.ok((await ok('sales2', 'GET', '/sales-orders')).some((o) => o.id === id));
  await assert.rejects(ctx.pool.query(`UPDATE order_comments SET body = 'x'`), /immutable/);
  await ok('manager', 'DELETE', `/sales-orders/${id}/assignments/${assignment}`);
  assert.equal((await call('sales2', 'GET', `/sales-orders/${id}`)).status, 404);
});

test('customer contacts, addresses, follow-ups and owner changes', async () => {
  const c = await customer('sales');
  await ok('sales', 'POST', `/customers/${c.id}/contacts`, { name: 'TEST Contact' });
  await ok('sales', 'POST', `/customers/${c.id}/addresses`, { kind: 'shipping', label: 'TEST Site', address: 'TEST road' });
  assert.equal((await call('sales', 'POST', `/customers/${c.id}/activities`, { kind: 'follow_up', body: 'x' })).status, 400);
  const activity = await ok('sales', 'POST', `/customers/${c.id}/activities`, { kind: 'follow_up', body: 'TEST call', dueOn: '2027-01-10' });
  assert.equal((await ok('sales', 'GET', '/customers')).find((x) => x.id === c.id).next_follow_up, '2027-01-10');
  await ok('sales', 'POST', `/customers/${c.id}/activities/${activity.id}/done`);
  let detail = await ok('sales', 'GET', `/customers/${c.id}`);
  assert.equal((await call('sales', 'DELETE', `/customers/${c.id}/contacts/${detail.contacts[0].id}`)).status, 403);
  await ok('manager', 'DELETE', `/customers/${c.id}/contacts/${detail.contacts[0].id}`);
  detail = await ok('sales', 'GET', `/customers/${c.id}`);
  assert.deepEqual([detail.contacts.length, detail.addresses.length, detail.activities.length], [0, 1, 1]);
  const sales2 = await ok('sales2', 'GET', '/auth/me');
  assert.equal((await call('sales', 'PATCH', `/customers/${c.id}`, { ownerId: sales2.id })).status, 400);
  await ok('manager', 'PATCH', `/customers/${c.id}`, { ownerId: sales2.id });
  assert.equal((await call('sales', 'GET', `/customers/${c.id}`)).status, 404);
});

test('product, tax and branch masters are maintained without changing issued values', async () => {
  const [product] = ctx.products;
  const created = await ok('admin', 'POST', '/masters/products', { ...productBody(product), sku: 'TEST-VAR-1', name: 'TEST variant', variantGroup: 'G1' });
  const form = fileForm(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'photo.png');
  const media = await ok('admin', 'POST', `/masters/products/${created.id}/media`, form);
  assert.equal((await ok('admin', 'GET', `/masters/products/${created.id}`)).media.length, 1);
  await ok('admin', 'DELETE', `/masters/products/${created.id}/media/${media.id}`);
  assert.equal((await call('admin', 'GET', `/masters/products/${created.id}/media/${media.id}`)).status, 404);

  const c = await customer('sales');
  const { id } = await newOrder('sales', c.id, '1');
  const [tax] = await ok('admin', 'GET', '/masters/tax-categories');
  const taxBody = { code: tax.code, name: tax.name, gstRate: '12' };
  await ok('admin', 'PATCH', `/masters/tax-categories/${tax.id}`, taxBody);
  assert.equal((await ok('admin', 'GET', '/masters/tax-categories'))[0].validated, false, 'a changed rate needs confirmation again');
  assert.equal((await getOrder('sales', id)).lines[0].tax_rate, '10.000');
  assert.equal((await call('sales', 'PATCH', `/masters/tax-categories/${tax.id}`, taxBody)).status, 403);
  await ok('admin', 'PATCH', `/masters/tax-categories/${tax.id}`, { ...taxBody, gstRate: '10' });
  await validateTax();

  const branch = await ok('admin', 'POST', '/masters/branches', { code: 'TEST-C', name: 'TEST C' });
  await ok('admin', 'POST', '/masters/warehouses', { code: 'WH-1', name: 'TEST store', branchId: branch.id });
  await ok('admin', 'POST', '/masters/suppliers', { code: 'S-1', name: 'TEST supplier' });
  await ok('admin', 'PUT', '/admin/numbering/sales_order', { prefix: 'ORD', padding: 6 });
  assert.match((await newOrder('sales', c.id)).number, /^ORD-/);
  await ok('admin', 'PUT', '/admin/numbering/sales_order', { prefix: 'SO', padding: 6 });
});

test('role administration applies to sessions that are already open', async () => {
  await ok('admin', 'POST', '/admin/roles', { code: 'test_viewer', name: 'TEST Viewer' });
  await ok('admin', 'PUT', '/admin/roles/test_viewer/permissions', { module: 'customers', action: 'view', scope: 'branch' });
  const temporaryPassword = 'Temporary-Passw0rd!';
  const { id } = await ok('admin', 'POST', '/admin/users',
    { email: 'viewer@test.local', fullName: 'TEST Viewer', temporaryPassword, roles: ['test_viewer'], branchIds: [ctx.branchA] });
  users.viewer = await signIn('viewer@test.local', temporaryPassword);
  await ok('viewer', 'POST', '/auth/password', { currentPassword: temporaryPassword, newPassword: 'Viewer-Passw0rd-2!' });
  await ok('viewer', 'GET', '/customers');
  await ok('admin', 'PUT', '/admin/roles/test_viewer/permissions', { module: 'customers', action: 'view' });
  assert.equal((await call('viewer', 'GET', '/customers')).status, 403);

  assert.equal((await call('admin', 'DELETE', '/admin/roles/test_viewer')).status, 409);
  assert.equal((await call('admin', 'DELETE', '/admin/roles/sales_manager')).status, 400);
  assert.equal((await call('admin', 'PUT', '/admin/roles/super_admin/permissions', { module: 'admin', action: 'view' })).status, 400);
  await ok('admin', 'PATCH', `/admin/users/${id}`, { isActive: false });
  assert.equal((await call('viewer', 'GET', '/auth/me')).status, 401, 'access change ends the session');
});

test('password recovery uses a single-use link and ends open sessions', async () => {
  const before = users.sales2;
  assert.deepEqual(await ok(undefined, 'POST', '/auth/forgot-password', { email: 'nobody@test.local' }), { ok: true });
  assert.deepEqual(await ok(undefined, 'POST', '/auth/forgot-password', { email: 'sales2@test.local' }), { ok: true });
  const outbox = join(ctx.dir, 'outbox');
  let files = [];
  for (let i = 0; i < 50 && !files.length; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    files = await readdir(outbox).catch(() => []);
  }
  assert.equal(files.length, 1);
  const token = JSON.parse(await readFile(join(outbox, files[0]), 'utf8')).text.match(/reset-password#(\S+)/)[1];
  const stored = await ctx.pool.query('SELECT token_hash FROM password_reset_tokens');
  assert.ok(stored.rows.every((row) => row.token_hash !== token));

  const newPassword = 'Recovered-Passw0rd!';
  await ok(undefined, 'POST', '/auth/reset-password', { token, newPassword });
  assert.equal((await call(undefined, 'POST', '/auth/reset-password', { token, newPassword })).status, 400);
  users.sales2 = before;
  assert.equal((await call('sales2', 'GET', '/auth/me')).status, 401);
  users.sales2 = await signIn('sales2@test.local', newPassword);
});

test('existing authenticator secrets are encrypted, rotate to a new key and keep working', async () => {
  const { protectMfaSecrets, isEncrypted } = require('../dist/common/secrets');
  const { totp, newTotpSecret } = require('../dist/common/crypto');
  const { config } = require('../dist/config');
  const { tx } = require('../dist/common/db');
  const secret = newTotpSecret();
  const stored = async () => (await ctx.pool.query(`SELECT mfa_secret FROM users WHERE email = 'gm@test.local'`)).rows[0].mfa_secret;
  const login = (offset) => call(undefined, 'POST', '/auth/login',
    { email: 'gm@test.local', password: ctx.password, otp: totp(secret, Math.floor(Date.now() / 30_000) + offset) });

  // Recreate an enrolment as the previous release stored it.
  await ctx.pool.query('ALTER TABLE users DROP CONSTRAINT users_mfa_secret_encrypted');
  await ctx.pool.query(`UPDATE users SET mfa_secret = $1, mfa_enabled = true WHERE email = 'gm@test.local'`, [secret]);
  await ctx.pool.query(`ALTER TABLE users ADD CONSTRAINT users_mfa_secret_encrypted CHECK (mfa_secret IS NULL OR mfa_secret LIKE '%.%.%.%.%') NOT VALID`);

  assert.equal(await tx(protectMfaSecrets), 1);
  const first = await stored();
  assert.ok(isEncrypted(first) && !first.includes(secret));
  assert.equal(await tx(protectMfaSecrets), 0, 'safe to repeat');
  assert.equal((await login(-1)).status, 201);
  await assert.rejects(ctx.pool.query(`UPDATE users SET mfa_secret = 'PLAINTEXT' WHERE email = 'gm@test.local'`), /users_mfa_secret_encrypted/);

  const original = await readFile(config.devKeyFile, 'utf8');
  const next = `k2:${randomBytes(32).toString('base64url')}`;
  await writeFile(config.devKeyFile, `${next},${original}`);
  assert.equal(await tx(protectMfaSecrets), 1);
  await writeFile(config.devKeyFile, next);
  assert.equal((await login(0)).status, 201, 'the retired key can be removed after rotation');

  const listed = JSON.stringify([await ok('admin', 'GET', '/admin/users'), await ok('admin', 'GET', '/admin/audit')]);
  assert.ok(!listed.includes(secret) && !listed.includes(await stored()));
  await ctx.pool.query(`UPDATE users SET mfa_secret = NULL, mfa_enabled = false WHERE email = 'gm@test.local'`);
  await writeFile(config.devKeyFile, `${next},${original}`);
});

test('a storage failure is reported and records nothing', async () => {
  const { config } = require('../dist/config');
  const c = await customer('sales');
  const { id } = await newOrder('sales', c.id);
  const good = config.storageDir;
  const blocker = join(ctx.dir, 'not-a-folder');
  await writeFile(blocker, 'x');
  config.storageDir = blocker;
  try {
    const failed = await call('sales', 'POST', `/sales-orders/${id}/attachments`, fileForm('%PDF-1.4 x', 'po.pdf', { kind: 'customer_po' }));
    assert.equal(failed.status, 503);
    assert.ok(!JSON.stringify(failed.data).includes(blocker));
    assert.equal((await getOrder('sales', id)).attachments.length, 0);
  } finally {
    config.storageDir = good;
  }
});
