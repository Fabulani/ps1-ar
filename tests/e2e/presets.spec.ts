import { test, expect, type Page } from '@playwright/test';
import { waitReady } from './helpers';

/**
 * The two looks, "authentic-ps1" and "custom-ps1" (src/psx/presets.ts): the URL parameter, the default, the dropdown at the
 * top of the PS1 look panel (it also drives the face folder) and per-part overrides. The pattern source has no face, but the
 * face rig and its panel exist, so `window.__ps1.face.atlasSize` and the "face" folder are there.
 */
const state = (page: Page) =>
  page.evaluate(() => ({
    snapRows: window.__ps1!.parts.snapRows,
    atlasSize: window.__ps1!.face!.atlasSize,
    detail: window.__ps1!.face!.detail,
    preset: window.__ps1!.preset,
    parts: window.__ps1!.parts,
  }));

async function open(page: Page, query: string) {
  await page.goto(`./?source=pattern${query}`);
  await waitReady(page);
  const root = page.locator('.lil-gui.lil-root');
  for (const title of ['PS1 look', 'face']) {
    const t = root.locator('.lil-title', { hasText: title }).first();
    if ((await t.locator('xpath=..').getAttribute('class'))?.includes('lil-closed')) await t.click();
  }
  const row = (name: string) => root.locator('.lil-controller', { has: page.locator('.lil-name', { hasText: new RegExp(`^${name}$`) }) });
  return { root, row };
}

test('the default is custom-ps1: snap grid 120 rows and a 256 atlas', async ({ page }) => {
  await page.goto('./?source=pattern');
  await waitReady(page);
  const s = await state(page);
  expect(s.snapRows).toBe(120);
  expect(s.atlasSize).toBe(256);
  expect(s.preset).toBe('custom-ps1');
});

test('?preset=authentic gives a one-pixel snap (240 rows) and a 128 atlas', async ({ page }) => {
  await page.goto('./?source=pattern&preset=authentic');
  await waitReady(page);
  const s = await state(page);
  expect(s.snapRows).toBe(240);
  expect(s.atlasSize).toBe(128);
  expect(s.preset).toBe('authentic-ps1');
  expect(s.detail).toBe('low');
  expect(s.parts).toMatchObject({ pixelate: true, rows: 240, nearest: true, dither: true, colorReduce: true, colorLevels: 32, vertexSnap: true, affine: 1 });
});

test('?preset=custom is the default, and a per-part parameter overrides the preset', async ({ page }) => {
  await page.goto('./?source=pattern&preset=custom');
  await waitReady(page);
  expect(await state(page)).toMatchObject({ snapRows: 120, atlasSize: 256, preset: 'custom-ps1' });
  await page.goto('./?source=pattern&preset=authentic&snapRows=60&vertexSnap=0');
  await waitReady(page);
  const s = await state(page);
  expect(s.snapRows).toBe(60);
  expect(s.parts.vertexSnap).toBe(false);
  expect(s.atlasSize).toBe(128); // the rest still comes from the preset
  expect(s.preset).toBe('authentic-ps1');
});

test('the dropdown at the top of the panel lists exactly the two presets, defaults to custom-ps1 and has no CUSTOM entry', async ({ page }) => {
  const { root, row } = await open(page, '');
  const select = row('preset').locator('select');
  await expect(select).toHaveValue('custom-ps1');
  expect(await select.locator('option').allTextContents()).toEqual(['authentic-ps1', 'custom-ps1']);
  // it is the first control of the panel
  const first = root.locator('.lil-controller').first();
  await expect(first.locator('.lil-name')).toHaveText('preset');
});

test('picking a preset sets every value it covers, including the face folder; any control can be changed afterwards and the dropdown keeps the last preset', async ({ page }) => {
  const { row } = await open(page, '');
  await row('preset').locator('select').selectOption('authentic-ps1');
  await page.waitForFunction(() => window.__ps1!.face!.atlasSize === 128);
  let s = await state(page);
  expect(s.snapRows).toBe(240);
  expect(s.atlasSize).toBe(128);
  expect(s.preset).toBe('authentic-ps1');
  await expect(row('atlas size').locator('select')).toHaveValue('128'); // the face folder follows
  await expect(row('snap grid').locator('input[type=text], input[type=number]').first()).toHaveValue('240');

  // change things by hand: the dropdown still says authentic-ps1
  await page.evaluate(() => window.__ps1!.setParts({ snapRows: 90, vertexSnap: false, rows: 120 }));
  await row('atlas size').locator('select').selectOption('64');
  await page.waitForFunction(() => window.__ps1!.face!.atlasSize === 64);
  await row('detail').locator('select').selectOption('mid');
  await page.waitForFunction(() => window.__ps1!.face!.detail === 'mid');
  await expect(row('preset').locator('select')).toHaveValue('authentic-ps1');

  // picking the other preset resets everything it covers
  await row('preset').locator('select').selectOption('custom-ps1');
  await page.waitForFunction(() => window.__ps1!.face!.atlasSize === 256);
  s = await state(page);
  expect(s.snapRows).toBe(120);
  expect(s.parts).toMatchObject({ vertexSnap: true, rows: 240, pixelate: true, affine: 1 });
  expect(s.detail).toBe('low');
  expect(s.preset).toBe('custom-ps1');
  await expect(row('atlas size').locator('select')).toHaveValue('256');
  await expect(row('detail').locator('select')).toHaveValue('low');
});

test('the P N D C V A keys still toggle the parts and leave the preset shown', async ({ page }) => {
  const { row } = await open(page, '&preset=authentic');
  await page.keyboard.press('v');
  expect((await state(page)).parts.vertexSnap).toBe(false);
  await page.keyboard.press('v');
  expect((await state(page)).parts.vertexSnap).toBe(true);
  await page.keyboard.press('a');
  expect((await state(page)).parts.affine).toBe(0);
  await expect(row('preset').locator('select')).toHaveValue('authentic-ps1');
});
