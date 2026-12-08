import { test, expect } from '@playwright/test';
import { PARTS_OFF, waitReady } from './helpers';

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

test('controls: keyboard shortcuts toggle each look part, and the number keys do nothing', async ({ page }) => {
  await page.goto(`./?source=pattern&${PARTS_OFF}`);
  await waitReady(page);
  const parts = () => page.evaluate(() => window.__ps1!.parts);
  expect(await parts()).toMatchObject({ pixelate: false, nearest: false, dither: false, colorReduce: false, vertexSnap: false, affine: 0 });
  const keys = [['p', 'pixelate'], ['n', 'nearest'], ['d', 'dither'], ['c', 'colorReduce'], ['v', 'vertexSnap']] as const;
  for (const [key, part] of keys) {
    await page.keyboard.press(key);
    expect((await parts())[part], `${key} on`).toBe(true);
  }
  await page.keyboard.press('a');
  expect((await parts()).affine).toBe(1);
  expect(await parts()).toMatchObject({ pixelate: true, rows: 240, nearest: true, dither: true, colorReduce: true, colorLevels: 32, vertexSnap: true, affine: 1 });
  for (const [key, part] of keys) {
    await page.keyboard.press(key);
    expect((await parts())[part], `${key} off`).toBe(false);
  }
  await page.keyboard.press('a');
  expect((await parts()).affine).toBe(0);
  await page.keyboard.press('p');
  await page.keyboard.press('p');
  const before = await parts();
  for (const k of ['1', '2', '3', '4']) await page.keyboard.press(k); // the old preset keys
  expect(await parts()).toEqual(before);
  await expect(page.locator('.lil-gui.lil-root')).toBeVisible(); // the root panel (it also holds the nested "face" folder)
  await expect(page.locator('.lil-gui.lil-root .lil-controller', { hasText: /^preset/i })).toHaveCount(1); // the preset dropdown only: no key picks a preset
});

test('the default look is custom-ps1 and an unknown ?preset= value (the old OFF) is ignored', async ({ page }) => {
  await page.goto('./?source=pattern&preset=OFF');
  await waitReady(page);
  expect(await page.evaluate(() => window.__ps1!.parts)).toEqual({
    pixelate: true, rows: 240, nearest: true, dither: true, colorReduce: true, colorLevels: 32, vertexSnap: true, snapRows: 120, affine: 1,
  });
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
