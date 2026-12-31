import { expect, test } from '@playwright/test';
import { signIn } from './helpers.mjs';

test('Phase 2–5 routes render cleanly without overflow for authorized admin/manager users', async ({ browser }) => {
  const page = await signIn(browser, 'gm');
  try {
  const routes = [
    '/suppliers',
    '/bom',
    '/fulfilment',
    '/purchasing/requisitions',
    '/purchasing/rfqs',
    '/purchasing/orders',
    '/purchasing/approvals',
    '/purchasing/receipts',
    '/purchasing/inspections',
    '/purchasing/returns',
    '/purchasing/invoices',
    '/purchasing/reports',
    '/inventory',
    '/inventory/reorder',
    '/inventory/transfers',
    '/inventory/adjustments',
    '/production',
    '/production/work-orders',
    '/production/kanban',
    '/production/calendar',
    '/production/machines',
    '/production/qc',
    '/production/checklists',
    '/dispatch',
    '/dispatch/returns',
    '/finance',
    '/finance/invoices',
    '/finance/receipts',
    '/finance/payables',
    '/finance/accounting',
    '/hr',
    '/hr/attendance',
    '/hr/leave',
    '/hr/payroll',
    '/hr/recruitment',
    '/hr/self-service',
  ];

  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator('h1')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    expect(overflow, `horizontal overflow on ${route}`).toBe(false);
  }
  } finally {
    await page.context().close();
  }
});
