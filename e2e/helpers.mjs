import { expect } from '@playwright/test';

export const PASSWORD = 'Dev-only-Passw0rd!';
const HEADERS = { 'x-requested-with': 'trendzone' };
export const PDF = { name: 'customer-po.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 TEST purchase order') };

export async function signIn(browser, who, password = PASSWORD) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(who.includes('@') ? who : `${who}@test.local`);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  return page;
}

/** Calls the API with the page's own session, the same way the UI does. */
export async function call(page, method, path, data, headers) {
  const response = await page.request.fetch(`/api${path}`, { method, data, headers: { ...HEADERS, ...headers } });
  const body = response.headers()['content-type']?.includes('json') ? await response.json() : await response.body();
  return { status: response.status(), body };
}

export async function ok(page, method, path, data) {
  const result = await call(page, method, path, data);
  expect(result.status, `${method} ${path} ${JSON.stringify(result.body)}`).toBeLessThan(300);
  return result.body;
}

export async function makeOrder(page, { channel = 'retail', quantity = '2' } = {}) {
  const lookups = await ok(page, 'GET', '/masters/lookups');
  const products = await ok(page, 'GET', '/masters/products');
  const branchId = lookups.branches.find((b) => b.code === 'TEST-A').id;
  const customer = await ok(page, 'POST', '/customers', { name: `TEST ${channel} ${Date.now()}`, channel, branchId });
  const mattress = products.find((p) => p.sku === 'TEST-SKU-2');
  const { id } = await ok(page, 'POST', '/sales-orders', {
    customerId: customer.id, priceMode: 'exclusive', dueDate: '2027-02-01', paymentTerms: 'TEST 30 days',
    deliveryAddress: 'TEST address', lines: [{ productId: mattress.id, quantity }],
  });
  return { id, customer };
}

export const summary = (page, label) => page.locator('summary', { hasText: label });
export const card = (page, title) => page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) });
export const status = (page, value) => page.locator('main span.rounded-full', { hasText: value }).first();

/** Phone and desktop layouts must not scroll sideways. */
export async function fits(page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

export async function upload(page) {
  const documents = card(page, 'Customer PO and documents');
  await documents.getByLabel('Document type').selectOption('customer_po');
  await documents.getByLabel('File (PDF, PNG or JPEG)').setInputFiles(PDF);
  await documents.getByRole('button', { name: 'Upload' }).click();
  await expect(documents.getByRole('link', { name: PDF.name })).toBeVisible();
}
