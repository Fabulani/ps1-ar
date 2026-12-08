import { test, expect } from '@playwright/test';

test('app boots with a WebGL2 canvas and no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('./');
  await expect(page.locator('canvas#app')).toBeAttached();
  await page.waitForFunction(() => (window as unknown as { __ps1?: { ready: boolean } }).__ps1?.ready === true);
  const flags = await page.evaluate(() => (window as unknown as { __ps1: unknown }).__ps1);
  expect(flags).toEqual({ ready: true, webgl2: true });
  expect(errors).toEqual([]);
});
