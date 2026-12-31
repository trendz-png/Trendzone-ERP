import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { call, card, fits, makeOrder, ok, signIn, status, summary, upload } from './helpers.mjs';

async function download(page, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name }).click()]);
  return readFile(await file.path());
}

test('lead to approved order: revised quotation, checked exports, PO, independent approval', async ({ browser }, info) => {
  const name = `TEST Lead ${info.project.name} ${Date.now()}`;
  const sales = await signIn(browser, 'sales');

  await sales.goto('/leads');
  await summary(sales, 'New enquiry').click();
  await sales.getByLabel('Lead or company name').fill(name);
  await sales.getByLabel('Channel').selectOption('retail');
  await sales.getByLabel('Branch').selectOption({ label: 'TEST Branch A' });
  await sales.getByRole('button', { name: 'Record enquiry' }).click();
  await sales.getByRole('row', { name }).getByRole('link').click();
  await sales.getByRole('button', { name: 'Convert to customer' }).click();
  await sales.getByRole('link', { name: 'Create quotation' }).click();

  await sales.getByLabel('Valid until').fill('2027-01-31');
  await sales.getByLabel('Product (line 1)').selectOption({ label: 'TEST-SKU-1 — TEST Cushion' });
  await sales.getByRole('button', { name: 'Save quotation' }).click();
  await expect(sales).toHaveURL(/quotations\/[0-9a-f-]{36}$/);
  const quotationUrl = sales.url();

  await summary(sales, 'Edit quotation').click();
  await sales.getByLabel('Quantity').fill('3');
  await sales.getByRole('button', { name: 'Add line' }).click();
  await sales.getByLabel('Product (line 2)').selectOption({ label: 'TEST-SKU-2 — TEST Mattress' });
  await sales.getByRole('button', { name: 'Save revision' }).click();
  await expect(sales.getByText('revision 2 ·')).toBeVisible();
  await expect(summary(sales, 'Earlier revisions (1)')).toBeVisible();
  await fits(sales);
  await sales.getByRole('button', { name: 'Mark as sent' }).click();
  await sales.getByRole('button', { name: 'Customer accepted' }).click();

  const manager = await signIn(browser, 'manager');
  await manager.goto(quotationUrl);
  const { readSheet } = await import('read-excel-file/node');
  const sheet = await readSheet(await download(manager, 'Download Excel'));
  expect(sheet.find((row) => row[5] === 'Total').slice(6)).toEqual([9500, 950, 10450]);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(await download(manager, 'Download PDF')), verbosity: 0 }).promise;
  const text = (await (await pdf.getPage(1)).getTextContent()).items.map((item) => item.str).join(' ');
  expect(text).toContain('INR 10450.00');

  await sales.reload();
  await sales.getByRole('link', { name: 'Create sales order' }).click();
  await sales.getByLabel('Customer PO number').fill('PO-TEST-1');
  await sales.getByLabel('Promised delivery date').fill('2027-02-20');
  await sales.getByLabel('Payment terms').fill('TEST 30 days');
  await sales.getByLabel('Delivery address').fill('TEST delivery address');
  await sales.getByRole('button', { name: 'Save draft order' }).click();
  await expect(sales).toHaveURL(/orders\/[0-9a-f-]{36}$/);
  await upload(sales);
  await sales.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(status(sales, 'Submitted')).toBeVisible();
  await fits(sales);
  const orderPath = new URL(sales.url()).pathname;
  const id = orderPath.split('/').pop();
  const { number } = await ok(sales, 'GET', `/sales-orders/${id}`);

  await manager.goto('/approvals');
  await manager.getByRole('link', { name: `Review ${number}` }).click();
  await manager.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(status(manager, 'Approved')).toBeVisible();
  await manager.reload();
  await expect(status(manager, 'Approved')).toBeVisible();
  await expect(card(manager, 'Timeline').getByText('Approved')).toBeVisible();
  await expect(manager.getByText('Fulfilment handoff: Awaiting availability check, 2 line(s)')).toHaveCount(1);
  await expect(card(manager, 'Lines').getByText('₹10,450.00').last()).toBeVisible();
  await fits(manager);
  expect((await call(manager, 'POST', `/sales-orders/${id}/approve`, { version: 1 })).status).not.toBeLessThan(300);

  const admin = await signIn(browser, 'admin');
  const entries = (await ok(admin, 'GET', '/admin/audit')).filter((e) => e.entity_id === id).map((e) => e.action);
  expect(entries).toEqual(expect.arrayContaining(['sales_orders.create', 'sales_orders.submit', 'sales_orders.approve']));
  await admin.goto('/audit');
  await expect(admin.getByRole('table')).toBeVisible();
  await fits(admin);
});

test('reject with remarks, revise and resubmit; a stale approval is refused', async ({ browser }) => {
  const sales = await signIn(browser, 'sales');
  const { id } = await makeOrder(sales);
  await sales.goto(`/orders/${id}`);
  await sales.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(status(sales, 'Submitted')).toBeVisible();

  const manager = await signIn(browser, 'manager');
  await manager.goto(`/orders/${id}`);
  await manager.getByRole('button', { name: 'Reject' }).click();
  await expect(manager.getByRole('alert').first()).toBeVisible();
  await manager.getByLabel('Remarks').fill('TEST correct the quantity');
  await manager.getByRole('button', { name: 'Reject' }).click();
  await expect(status(manager, 'Rejected')).toBeVisible();

  await sales.reload();
  await summary(sales, 'Edit order').click();
  await sales.getByLabel('Quantity').fill('3');
  await sales.getByRole('button', { name: 'Save revision' }).click();
  await expect(status(sales, 'Draft')).toBeVisible();
  await sales.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(status(sales, 'Submitted')).toBeVisible();

  await manager.reload();
  const second = await manager.context().newPage();
  await second.goto(`/orders/${id}`);
  await expect(second.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();
  await manager.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(status(manager, 'Approved')).toBeVisible();
  await second.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(second.getByRole('alert').first()).toBeVisible();

  await expect(card(manager, 'Timeline').getByText('TEST correct the quantity')).toBeVisible();
  await summary(manager, 'Submitted and replaced revisions').click();
  await expect(manager.getByRole('heading', { name: /Revision 1 ·/ })).toBeVisible();
  expect((await ok(manager, 'GET', `/sales-orders/${id}`)).approvals.map((a) => a.decision)).toEqual(['rejected', 'approved']);
  await fits(manager);
});

test('self, branch, limit, credit and file access are denied in the UI and by the API', async ({ browser }) => {
  const manager = await signIn(browser, 'manager');
  const own = await makeOrder(manager);
  await manager.goto(`/orders/${own.id}`);
  await manager.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(manager.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await expect(manager.getByText(/Approve is blocked:/)).toBeVisible();
  const version = (await ok(manager, 'GET', `/sales-orders/${own.id}`)).version;
  expect((await call(manager, 'POST', `/sales-orders/${own.id}/approve`, { version })).status).toBe(403);
  await fits(manager);

  const sales = await signIn(browser, 'sales');
  const large = await makeOrder(sales, { quantity: '20' });
  await upload(await sales.goto(`/orders/${large.id}`).then(() => sales));
  await sales.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(status(sales, 'Submitted')).toBeVisible();
  await manager.goto(`/orders/${large.id}`);
  await expect(manager.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await expect(manager.getByText(/Approve is blocked:.*limit/i)).toBeVisible();
  const order = await ok(manager, 'GET', `/sales-orders/${large.id}`);
  expect((await call(manager, 'POST', `/sales-orders/${large.id}/approve`, { version: order.version })).status).toBe(403);

  await sales.goto(`/customers/${large.customer.id}`);
  await summary(sales, 'Edit profile').click();
  await expect(sales.getByLabel('Customer name')).toBeVisible();
  await expect(sales.getByLabel('Credit limit (INR)')).toHaveCount(0);
  expect((await call(sales, 'PATCH', `/customers/${large.customer.id}`, { creditLimit: '999999' })).status).toBe(400);

  const file = `/sales-orders/${large.id}/attachments/${order.attachments[0].id}`;
  const outsider = await signIn(browser, 'other');
  await outsider.goto(`/orders/${large.id}`);
  await expect(outsider.getByRole('alert').first()).toBeVisible();
  expect((await call(outsider, 'GET', file)).status).toBe(404);
  const anonymous = await (await browser.newContext()).newPage();
  expect((await call(anonymous, 'GET', file)).status).toBe(401);
});
