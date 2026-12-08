import { test, expect } from '@playwright/test';
import { waitReady } from './helpers';

test('app boots with a WebGL2 canvas and no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('./?source=pattern');
  await expect(page.locator('canvas#app')).toBeAttached();
  await waitReady(page);
  const flags = await page.evaluate(() => ({
    ready: window.__ps1!.ready,
    webgl2: window.__ps1!.webgl2,
    source: window.__ps1!.source,
  }));
  expect(flags).toEqual({ ready: true, webgl2: true, source: 'pattern' });
  expect(errors).toEqual([]);
});

test('controls: keyboard shortcuts switch presets and toggle parts', async ({ page }) => {
  await page.goto('./?source=pattern&preset=OFF');
  await waitReady(page);
  await page.keyboard.press('3');
  expect(await page.evaluate(() => window.__ps1!.parts)).toMatchObject({ pixelate: true, rows: 240, colorLevels: 32, affine: 1 });
  await page.keyboard.press('d');
  expect(await page.evaluate(() => window.__ps1!.parts.dither)).toBe(false);
  await page.keyboard.press('p');
  expect(await page.evaluate(() => window.__ps1!.factor)).toBe(1);
  await page.keyboard.press('1');
  expect(await page.evaluate(() => window.__ps1!.parts)).toMatchObject({ rows: 450, colorLevels: 64 });
  await expect(page.locator('.lil-gui')).toBeVisible();
});
