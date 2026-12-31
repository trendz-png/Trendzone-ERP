import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { call, card, fits, makeOrder, ok, PDF, signIn, status, summary } from './helpers.mjs';

/** RFC 6238 code, as an authenticator app would show it. */
function totp(secret, step = Math.floor(Date.now() / 30_000)) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', key).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function resetLink(email) {
  const dir = process.env.E2E_OUTBOX;
  for (const file of (await readdir(dir)).sort().reverse()) {
    const message = await readFile(join(dir, file), 'utf8');
    const link = message.includes(email) && message.replace(/=\r?\n/g, '').match(/\/reset-password#[A-Za-z0-9_-]+/);
    if (link) return link[0];
  }
  return undefined;
}

test('editing a product leaves issued orders unchanged', async ({ browser }, info) => {
  const admin = await signIn(browser, 'admin');
  const sku = `TEST-E2E-${info.project.name}-${Date.now()}`;
  const [seed] = await ok(admin, 'GET', '/masters/products');
  const product = await ok(admin, 'POST', '/masters/products', {
    sku, name: 'TEST editable', taxCategoryId: seed.tax_category_id, unitCode: seed.unit_code,
    retailPrice: '100.00', wholesalePrice: '90.00', dealerPrice: '80.00',
  });
  const sales = await signIn(browser, 'sales');
  const { customer } = await makeOrder(sales);
  const { id } = await ok(sales, 'POST', '/sales-orders', {
    customerId: customer.id, priceMode: 'exclusive', dueDate: '2027-02-01', paymentTerms: 'TEST', deliveryAddress: 'TEST',
    lines: [{ productId: product.id, quantity: '2' }],
  });

  await admin.goto(`/products/${product.id}`);
  await summary(admin, 'Edit product').click();
  await admin.getByLabel('Retail price').fill('150.00');
  await admin.getByRole('button', { name: 'Save product' }).click();
  await expect(card(admin, 'Prices').getByText('Retail ₹150.00')).toBeVisible();
  await expect(card(admin, 'Earlier prices').getByRole('cell', { name: '₹100.00' })).toBeVisible();
  await fits(admin);

  await sales.goto(`/orders/${id}`);
  await expect(card(sales, 'Lines').getByRole('cell', { name: '₹100.00' })).toBeVisible();
  await expect(card(sales, 'Lines').getByText('₹220.00').last()).toBeVisible();
});

test('user administration, password recovery and authenticator sign-in', async ({ browser }, info) => {
  const email = `e2e-${info.project.name}-${Date.now()}@test.local`;
  const temporary = 'Temporary-Passw0rd!';
  const admin = await signIn(browser, 'admin');
  await admin.goto('/admin');
  await summary(admin, 'New user').click();
  const newUser = admin.locator('details', { hasText: 'Temporary password' }).first();
  await newUser.getByLabel('Full name').fill('TEST E2E User');
  await newUser.getByLabel('Email').fill(email);
  await newUser.getByLabel('Temporary password').fill(temporary);
  await newUser.getByLabel('Role').selectOption({ label: 'Sales Executive' });
  await newUser.getByLabel('Branch').selectOption({ label: 'TEST Branch A' });
  await newUser.getByRole('button', { name: 'Create user' }).click();
  await expect(admin.getByRole('cell', { name: email })).toBeVisible();
  await fits(admin);

  const user = await signIn(browser, email, temporary);
  await expect(user.getByText('Change your temporary password to continue.')).toBeVisible();
  await user.getByLabel('Current password').fill(temporary);
  await user.getByLabel('New password').fill('Chosen-Passw0rd-1!');
  await user.getByRole('button', { name: 'Change password' }).click();
  await expect(user).toHaveURL(/\/$/);

  const anonymous = await (await browser.newContext()).newPage();
  await anonymous.goto('/login');
  await anonymous.getByRole('link', { name: 'Forgotten password?' }).click();
  await anonymous.getByLabel('Email').fill(email);
  await anonymous.getByRole('button', { name: 'Send reset link' }).click();
  await expect(anonymous.getByText('a reset link is on its way')).toBeVisible();
  await expect.poll(() => resetLink(email)).toBeTruthy();
  const link = await resetLink(email);
  await anonymous.goto(link);
  await anonymous.getByLabel('New password *', { exact: true }).fill('Recovered-Passw0rd-2!');
  await anonymous.getByLabel('Repeat new password').fill('Recovered-Passw0rd-2!');
  await anonymous.getByRole('button', { name: 'Set password' }).click();
  await expect(anonymous.getByText('Password changed.')).toBeVisible();
  expect((await call(user, 'GET', '/auth/me')).status, 'recovery ends open sessions').toBe(401);

  const again = await signIn(browser, email, 'Recovered-Passw0rd-2!');
  await again.goto('/account');
  await again.getByRole('button', { name: 'Set up authenticator' }).click();
  const secret = (await again.locator('code').textContent()).trim();
  await again.getByLabel('Authenticator code').fill(totp(secret));
  await again.getByRole('button', { name: 'Enable' }).click();
  await expect(again).toHaveURL(/\/$/);
  await again.getByRole('button', { name: 'Sign out' }).click();
  await again.getByLabel('Email').fill(email);
  await again.getByLabel('Password').fill('Recovered-Passw0rd-2!');
  await again.getByRole('button', { name: 'Sign in' }).click();
  await again.getByLabel('Authenticator code').fill(totp(secret, Math.floor(Date.now() / 30_000) + 1));
  await again.getByRole('button', { name: 'Sign in' }).click();
  await expect(again.getByRole('button', { name: 'Sign out' })).toBeVisible();

  // Disabling the account ends its open session.
  await admin.reload();
  await summary(admin, 'Edit user').click();
  await admin.getByRole('combobox', { name: 'Edit user' }).selectOption({ label: `TEST E2E User (${email})` });
  await admin.getByLabel('Access').selectOption('false');
  await admin.getByRole('button', { name: 'Save user' }).click();
  await expect(admin.getByText('Saved.')).toBeVisible();
  expect((await call(again, 'GET', '/auth/me')).status).toBe(401);
});

test('every channel gets a unique order reference and keeps its attachment', async ({ browser }) => {
  const sales = await signIn(browser, 'sales');
  const { channels, branches } = await ok(sales, 'GET', '/masters/lookups');
  expect(channels.map((c) => c.code).sort()).toEqual(['corporate', 'dealer', 'distributor', 'franchise', 'online', 'retail']);
  const branchId = branches.find((b) => b.code === 'TEST-A').id;
  const made = [];
  for (const channel of channels) {
    const name = `TEST ${channel.code} ${Date.now()}`;
    const customer = await ok(sales, 'POST', '/customers', { name, channel: channel.code, branchId });
    await sales.goto('/orders/new');
    await sales.getByLabel('Customer *').selectOption(customer.id);
    await sales.getByLabel('Promised delivery date').fill('2027-03-01');
    await sales.getByLabel('Payment terms').fill('TEST terms');
    await sales.getByLabel('Delivery address').fill('TEST address');
    await sales.getByLabel('Product (line 1)').selectOption({ label: 'TEST-SKU-1 — TEST Cushion' });
    if (!made.length) {
      await fits(sales);
      await sales.getByLabel('Quantity').fill('0');
      await sales.getByRole('button', { name: 'Save draft order' }).click();
      await expect(sales.getByRole('alert').first()).toBeVisible();
      await sales.getByLabel('Quantity').fill('1');
    }
    await sales.getByRole('button', { name: 'Save draft order' }).click();
    await expect(sales).toHaveURL(/orders\/[0-9a-f-]{36}$/);
    const id = sales.url().split('/').pop();
    const documents = card(sales, 'Customer PO and documents');
    await documents.getByLabel('Document type').selectOption('customer_po');
    await documents.getByLabel('File (PDF, PNG or JPEG)').setInputFiles(PDF);
    await documents.getByRole('button', { name: 'Upload' }).click();
    await expect(documents.getByRole('link', { name: PDF.name })).toBeVisible();
    await expect(status(sales, 'Draft')).toBeVisible();
    made.push(await ok(sales, 'GET', `/sales-orders/${id}`));
  }
  expect(new Set(made.map((o) => o.number)).size).toBe(channels.length);
  for (const order of made) {
    const file = await call(sales, 'GET', `/sales-orders/${order.id}/attachments/${order.attachments[0].id}`);
    expect(Buffer.compare(file.body, PDF.buffer)).toBe(0);
  }

  // Key screens fit the viewport.
  const admin = await signIn(browser, 'admin');
  const manager = await signIn(browser, 'manager');
  for (const [page, path] of [
    [sales, '/'], [sales, '/leads'], [sales, '/customers'], [sales, `/customers/${made[0].customer.id}`], [sales, '/quotations'],
    [sales, '/orders'], [manager, '/approvals'], [admin, '/admin'], [admin, '/products'], [sales, '/account'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Loading…')).toHaveCount(0);
    await fits(page);
  }
  if ((sales.viewportSize()?.width ?? 0) < 768) {
    await expect(sales.getByRole('navigation', { name: 'Main' })).toBeHidden();
    await sales.getByRole('button', { name: 'Menu' }).click();
    await expect(sales.getByRole('navigation', { name: 'Main' })).toBeVisible();
  }
});
