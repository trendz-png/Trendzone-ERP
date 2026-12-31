import { expect, test } from '@playwright/test';
import { signIn } from './helpers.mjs';

test('Phase 6 CMS, public site, support and portal routes render cleanly', async ({ browser }) => {
  const page = await signIn(browser, 'gm');
  try {
    for (const route of ['/cms', '/site', '/support', '/portals']) {
      await page.goto(route);
      await expect(page.locator('h1')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
      expect(overflow, `horizontal overflow on ${route}`).toBe(false);
    }
  } finally {
    await page.context().close();
  }
});
