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
  await expect(page.locator('.lil-gui.lil-root')).toBeVisible(); // the root panel (it also holds the nested "face" folder)
});

test.describe('rendering failures show an on-screen message instead of a blank page', () => {
  test('WebGL2 unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (type === 'webgl2' || type === 'webgl') return null;
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await page.goto('./?source=pattern');
    const msg = page.locator('[data-testid="status"]');
    await expect(msg).toBeVisible();
    await expect(msg).toContainText(/WebGL2/);
    expect(await page.evaluate(() => window.__ps1?.ready)).toBeFalsy();
  });

  test('shader program fails to link', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = WebGL2RenderingContext.prototype.getProgramParameter;
      WebGL2RenderingContext.prototype.getProgramParameter = function (program: WebGLProgram, pname: number) {
        if (pname === 0x8b82) return false; // LINK_STATUS
        return orig.call(this, program, pname);
      };
    });
    await page.goto('./?source=pattern');
    const msg = page.locator('[data-testid="status"]');
    await expect(msg).toBeVisible();
    await expect(msg).toContainText(/render|graphics/i);
  });

  test('a throwing GL call during rendering', async ({ page }) => {
    await page.addInitScript(() => {
      WebGL2RenderingContext.prototype.linkProgram = function () {
        throw new Error('link exploded');
      };
    });
    await page.goto('./?source=pattern');
    await expect(page.locator('[data-testid="status"]')).toContainText(/render|graphics/i);
  });
});
