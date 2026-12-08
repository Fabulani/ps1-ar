import { test, expect } from '@playwright/test';
import { waitReady } from './helpers';

// Chromium runs with --use-fake-device-for-media-stream / --use-fake-ui-for-media-stream (playwright.config.ts).
test('camera source: fake media stream reaches ready with no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('./');
  await waitReady(page);
  const info = await page.evaluate(() => ({
    source: window.__ps1!.source,
    webgl2: window.__ps1!.webgl2,
    lowRes: window.__ps1!.lowRes,
    factor: window.__ps1!.factor,
  }));
  expect(info.source).toBe('camera');
  expect(info.webgl2).toBe(true);
  expect(info.lowRes[0]).toBeGreaterThan(0);
  expect(info.factor).toBeGreaterThanOrEqual(1);
  await expect(page.locator('[data-testid="status"]')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test.describe('camera failures show an on-screen message', () => {
  test('permission denied', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    });
    await page.goto('./');
    const msg = page.locator('[data-testid="status"]');
    await expect(msg).toBeVisible();
    await expect(msg).toContainText(/permission/i);
    expect(await page.evaluate(() => window.__ps1?.ready)).toBeFalsy();
  });

  test('no camera', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('none', 'NotFoundError'));
    });
    await page.goto('./');
    await expect(page.locator('[data-testid="status"]')).toContainText(/no camera/i);
  });
});
