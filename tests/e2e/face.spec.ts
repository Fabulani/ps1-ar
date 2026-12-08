import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import '../../src/debug';
import { PARTS_OFF } from './helpers';

/**
 * Face mesh end to end: Chromium plays tests/fixtures/face.y4m (a real face, looped) as the fake camera, the app tracks it
 * on the CPU delegate (SwiftShader's GPU delegate is unreliable in headless runs) and draws the PS1 face mesh.
 */
const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/face.y4m');

test.use({
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${FIXTURE}`,
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
  viewport: { width: 400, height: 400 },
});
test.setTimeout(120_000);

async function openApp(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // MediaPipe's TFLite logs "INFO: Created TensorFlow Lite XNNPACK delegate" through console.error; that is not a failure.
    if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text());
  });
  await page.goto(`./?${query}`);
  await page.waitForFunction(() => window.__ps1?.ready === true, undefined, { timeout: 30_000 });
  return errors;
}

async function waitForFace(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__ps1?.face?.visible === true || !!window.__ps1?.face?.error, undefined, { timeout: 90_000 });
  const error = await page.evaluate(() => window.__ps1?.face?.error);
  expect(error, 'face tracking failed to start').toBeFalsy();
}

interface Pair {
  width: number;
  height: number;
  on: Buffer;
  off: Buffer;
  /** Mesh bounds (NDC) of the frame the `on` image was rendered from, read in the same task as the pixels. */
  bounds: [number, number, number, number] | null;
}

/** Two readbacks of the SAME video frame (one synchronous task), the second with the mesh hidden. */
async function grabOnOff(page: Page): Promise<Pair> {
  const r = await page.evaluate(() => {
    const on = window.__ps1!.readPixels();
    // read in the same task as the readbacks: a tracking result arriving between separate evaluates moves the mesh
    const bounds = window.__ps1!.face!.bounds;
    window.__ps1!.face!.set({ showMesh: false });
    const off = window.__ps1!.readPixels();
    window.__ps1!.face!.set({ showMesh: true });
    return { width: on.width, height: on.height, on: on.base64, off: off.base64, bounds };
  });
  return { width: r.width, height: r.height, on: Buffer.from(r.on, 'base64'), off: Buffer.from(r.off, 'base64'), bounds: r.bounds };
}

/** Mean absolute RGB difference (0..255) and the share of pixels differing by more than `threshold`, over a pixel rect. */
function compare(p: Pair, rect: { x0: number; y0: number; x1: number; y1: number }, threshold = 8) {
  let sum = 0;
  let count = 0;
  let differing = 0;
  for (let y = rect.y0; y < rect.y1; y++) {
    for (let x = rect.x0; x < rect.x1; x++) {
      const i = (y * p.width + x) * 4;
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(p.on[i + c]! - p.off[i + c]!));
      sum += d;
      count++;
      if (d > threshold) differing++;
    }
  }
  return { mean: sum / count, share: differing / count, count };
}

const toRect = (b: [number, number, number, number], w: number, h: number, shrink = 0) => ({
  x0: Math.max(0, Math.ceil((b[0] * 0.5 + 0.5) * w) + shrink),
  x1: Math.min(w, Math.floor((b[2] * 0.5 + 0.5) * w) - shrink),
  y0: Math.max(0, Math.ceil((b[1] * 0.5 + 0.5) * h) + shrink),
  y1: Math.min(h, Math.floor((b[3] * 0.5 + 0.5) * h) - shrink),
});

test('pattern source: no tracker, no face mesh, no errors', async ({ page }) => {
  const errors = await openApp(page, 'source=pattern&pattern=ramp&delegate=cpu');
  await page.waitForTimeout(1500);
  const face = await page.evaluate(() => ({ ...window.__ps1!.face! }));
  expect(face.visible).toBe(false);
  expect(face.delegate).toBeNull();
  expect(face.detections).toBe(0);
  expect(face.error).toBeNull();
  expect(face.triangles).toBeGreaterThan(0);
  // the "face" folder of the control panel is there
  await expect(page.locator('.lil-gui.lil-root .lil-gui .lil-title', { hasText: 'face' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('tracks the fixture face and draws the PS1 mesh (CPU delegate)', async ({ page }) => {
  const errors = await openApp(page, 'delegate=cpu');
  await waitForFace(page);

  const face = await page.evaluate(() => ({ ...window.__ps1!.face!, bounds: window.__ps1!.face!.bounds }));
  expect(face.visible).toBe(true);
  expect(face.delegate).toBe('CPU');
  expect(face.detail).toBe('low'); // the default topology
  expect(face.triangles).toBeGreaterThanOrEqual(80);
  expect(face.triangles).toBeLessThanOrEqual(120);
  expect(face.vertices).toBeGreaterThanOrEqual(45);
  expect(face.vertices).toBeLessThanOrEqual(80);
  expect(face.detections).toBeGreaterThanOrEqual(1);
  expect(face.withFace).toBeGreaterThanOrEqual(1);
  expect(face.bakes).toBeGreaterThanOrEqual(1);
  expect(face.atlasSize).toBe(256);
  expect(face.bounds).not.toBeNull();
  const [minX, minY, maxX, maxY] = face.bounds!;
  // a face of sensible size, roughly centred in the frame
  expect(maxX - minX).toBeGreaterThan(0.3);
  expect(maxY - minY).toBeGreaterThan(0.3);
  expect((minX + maxX) / 2).toBeGreaterThan(-0.5);
  expect((minX + maxX) / 2).toBeLessThan(0.5);

  // The face region of the canvas differs with the mesh on and off; everything else is identical.
  // Bounds come from the very frame that was read back (pair.bounds), not from the earlier snapshot: the face moves
  // with every tracking result, so a rect computed from older bounds can leave the mesh poking out above it.
  await expect.poll(() => page.evaluate(() => window.__ps1!.face!.withFace > 0 && window.__ps1!.face!.bakes >= 1)).toBe(true);
  const pair = await grabOnOff(page);
  expect(pair.bounds).not.toBeNull();
  const rect = toRect(pair.bounds!, pair.width, pair.height, 6);
  const inside = compare(pair, rect);
  expect(inside.count).toBeGreaterThan(10_000);
  expect(inside.mean, 'mean difference inside the face').toBeGreaterThan(4);
  expect(inside.share, 'share of changed pixels inside the face').toBeGreaterThan(0.3);
  const outside = compare(pair, { x0: 0, y0: 0, x1: pair.width, y1: Math.max(1, rect.y0 - 8) });
  expect(outside.mean, 'above the face').toBe(0);
  expect(errors).toEqual([]);
});

for (const detail of ['low', 'mid'] as const) {
  for (const [width, height] of [[400, 400], [300, 480]] as const) {
    // 400x400 shows the whole square video; 300x480 (portrait) crops its sides, like a phone does.
    test(`the mesh stays glued to the camera picture (${detail}, ${width}x${height}): affine mapping, no snap, no lighting, no posterise reproduces the video`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const errors = await openApp(page, `delegate=cpu&${PARTS_OFF}`);
      await waitForFace(page);
      await page.evaluate((d) => {
        window.__ps1!.setParts({ vertexSnap: false, affine: 1 });
        window.__ps1!.face!.set({ lighting: false, posterise: false, atlasSize: 256, detail: d });
      }, detail);
      // let the bigger atlas bake from a new result
      const before = await page.evaluate(() => window.__ps1!.face!.bakes);
      await page.waitForFunction((n) => window.__ps1!.face!.bakes > n, before, { timeout: 30_000 });
      // The mesh follows the latest tracking result, the picture is the current video frame: on a loaded machine the
      // result can lag a frame or two behind a moving face. A misplaced mesh fails every attempt, a lag only some.
      let pair = await grabOnOff(page);
      let rect = { x0: 0, y0: 0, x1: 1, y1: 1 };
      let inside = compare(pair, rect, 40);
      for (let attempt = 0; attempt < 5; attempt++) {
        const bounds = await page.evaluate(() => window.__ps1!.face!.bounds!);
        pair = await grabOnOff(page);
        rect = toRect(bounds, pair.width, pair.height, 10);
        inside = compare(pair, rect, 40);
        if (inside.mean < 9 && inside.share < 0.05) break;
        const n = await page.evaluate(() => window.__ps1!.face!.bakes);
        await page.waitForFunction((b) => window.__ps1!.face!.bakes > b, n, { timeout: 30_000 });
      }
      expect(inside.count).toBeGreaterThan(10_000);
      // Atlas resampling blurs a little, but a misplaced, flipped or mirrored mesh would differ by far more.
      expect(inside.mean, 'mean difference inside the face').toBeLessThan(9);
      expect(inside.share, 'share of pixels off by more than 40').toBeLessThan(0.05);
      expect(errors).toEqual([]);
    });
  }
}

/** Mean of R, G, B over a pixel rect of a readback (0..255). */
function meanRgb(buf: Buffer, width: number, rect: { x0: number; y0: number; x1: number; y1: number }): number {
  let sum = 0;
  let n = 0;
  for (let y = rect.y0; y < rect.y1; y++) {
    for (let x = rect.x0; x < rect.x1; x++) {
      const i = (y * width + x) * 4;
      sum += buf[i]! + buf[i + 1]! + buf[i + 2]!;
      n += 3;
    }
  }
  return sum / n;
}

test('the lit face is not darker than the camera picture it covers (default look, both topologies, flat and smooth)', async ({ page }) => {
  const errors = await openApp(page, `delegate=cpu&${PARTS_OFF}`);
  await waitForFace(page);
  await page.evaluate(() => window.__ps1!.setParts({ vertexSnap: false, affine: 1 })); // placement exact, so the two images line up
  const bounds = await page.evaluate(() => window.__ps1!.face!.bounds!);
  for (const detail of ['low', 'mid'] as const) {
    for (const flatShading of [true, false]) {
      await page.evaluate((o) => window.__ps1!.face!.set(o), { detail, flatShading, posterise: true, posteriseLevels: 16, atlasSize: 128 });
      const before = await page.evaluate(() => window.__ps1!.face!.bakes);
      await page.waitForFunction((n) => window.__ps1!.face!.bakes > n, before, { timeout: 30_000 }).catch(() => {});
      const pair = await grabOnOff(page);
      const rect = toRect(bounds, pair.width, pair.height, Math.round(pair.width * 0.12)); // the inner face, away from the shaded rim
      const on = meanRgb(pair.on, pair.width, rect);
      const off = meanRgb(pair.off, pair.width, rect);
      expect(on / off, `${detail}, flat ${flatShading}: mesh ${on.toFixed(1)} vs camera ${off.toFixed(1)}`).toBeGreaterThan(0.93);
      expect(on / off).toBeLessThan(1.07);
    }
  }
  expect(errors).toEqual([]);
});

test('posterise quantises every baked texel to N levels per channel (16 by default), and off leaves full colour', async ({ page }) => {
  const errors = await openApp(page, 'delegate=cpu');
  await waitForFace(page);
  const grid = (n: number) => Array.from({ length: n }, (_, k) => Math.round((k / (n - 1)) * 255));
  const readAtlas = async () => {
    const before = await page.evaluate(() => window.__ps1!.face!.bakes);
    await page.waitForFunction((n) => window.__ps1!.face!.bakes > n, before, { timeout: 30_000 });
    const a = await page.evaluate(() => window.__ps1!.face!.readAtlas());
    return { ...a, data: Buffer.from(a.base64, 'base64') };
  };
  const offGrid = (data: Buffer, levels: number): number => {
    const g = new Set(grid(levels));
    let bad = 0;
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) if (!g.has(data[i + c]!)) bad++;
    return bad;
  };
  const distinct = (data: Buffer): number => {
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) seen.add(data[i + c]!);
    return seen.size;
  };

  // default: ON, 16 levels, atlas 256
  expect(await page.evaluate(() => ({ ...window.__ps1!.face!.readAtlas(), base64: '' }))).toEqual({ size: 256, levels: 16, base64: '' });
  let a = await readAtlas();
  expect(a.data.length).toBe(256 * 256 * 4);
  expect(offGrid(a.data, 16), 'texel channels off the 16-level grid').toBe(0);
  expect(distinct(a.data)).toBeGreaterThan(8); // a real picture, not one flat colour
  expect(distinct(a.data)).toBeLessThanOrEqual(16);

  await page.evaluate(() => window.__ps1!.face!.set({ posteriseLevels: 4 }));
  a = await readAtlas();
  expect(a.levels).toBe(4);
  expect(offGrid(a.data, 4), 'off the 4-level grid').toBe(0);
  expect(distinct(a.data)).toBeLessThanOrEqual(4);

  await page.evaluate(() => window.__ps1!.face!.set({ posteriseLevels: 32 }));
  a = await readAtlas();
  expect(offGrid(a.data, 32)).toBe(0);
  expect(distinct(a.data)).toBeGreaterThan(16);

  await page.evaluate(() => window.__ps1!.face!.set({ posterise: false }));
  a = await readAtlas();
  expect(a.levels).toBe(256);
  expect(offGrid(a.data, 32), 'with posterise off the atlas keeps full colour').toBeGreaterThan(1000);
  expect(distinct(a.data)).toBeGreaterThan(64);
  expect(errors).toEqual([]);
});

test('switching the topology rebuilds the mesh without leaking GPU buffers, and the face stays drawn', async ({ page }) => {
  const errors = await openApp(page, 'delegate=cpu');
  await waitForFace(page);
  const low = await page.evaluate(() => ({ t: window.__ps1!.face!.triangles, v: window.__ps1!.face!.vertices, gpu: { ...window.__ps1!.gpu } }));
  await page.evaluate(() => window.__ps1!.face!.set({ detail: 'mid' }));
  await page.waitForFunction(() => window.__ps1!.face!.detail === 'mid' && window.__ps1!.face!.visible, undefined, { timeout: 30_000 });
  const mid = await page.evaluate(() => ({ t: window.__ps1!.face!.triangles, v: window.__ps1!.face!.vertices, gpu: { ...window.__ps1!.gpu } }));
  expect(low.t).toBeLessThan(mid.t);
  expect(mid.t).toBe(280);
  expect(mid.v).toBe(159);
  // Many switches: the live geometry / texture counts return to the same values, they never accumulate.
  for (let i = 0; i < 12; i++) {
    const next = i % 2 === 0 ? ('low' as const) : ('mid' as const);
    await page.evaluate((d) => window.__ps1!.face!.set({ detail: d }), next);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // render with it
  }
  const last = await page.evaluate(() => ({ d: window.__ps1!.face!.detail, gpu: { ...window.__ps1!.gpu }, visible: window.__ps1!.face!.visible }));
  expect(last.d).toBe('mid');
  expect(last.gpu).toEqual(mid.gpu);
  await page.evaluate(() => window.__ps1!.face!.set({ detail: 'low' }));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await page.evaluate(() => window.__ps1!.gpu)).toEqual(low.gpu);
  await page.waitForFunction(() => window.__ps1!.face!.visible, undefined, { timeout: 30_000 });
  const pair = await grabOnOff(page);
  const bounds = await page.evaluate(() => window.__ps1!.face!.bounds!);
  expect(compare(pair, toRect(bounds, pair.width, pair.height, 6)).share).toBeGreaterThan(0.3);
  expect(errors).toEqual([]);
});

test('the face panel has detail, flat shading and posterise controls that drive the face', async ({ page }) => {
  const errors = await openApp(page, 'delegate=cpu');
  await waitForFace(page);
  const root = page.locator('.lil-gui.lil-root');
  for (const title of ['PS1 look', 'face']) {
    const t = root.locator('.lil-title', { hasText: title }).first();
    if ((await t.locator('xpath=..').getAttribute('class'))?.includes('lil-closed')) await t.click();
  }
  const row = (name: string) => root.locator('.lil-controller', { has: page.locator('.lil-name', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row('detail').locator('select')).toHaveValue('low');
  await expect(row('flat shading').locator('input[type=checkbox]')).toBeChecked();
  await expect(row('posterise atlas').locator('input[type=checkbox]')).toBeChecked();
  await expect(row('posterise levels')).toHaveCount(1);
  await expect(row('atlas size').locator('select')).toHaveValue('256');
  await row('detail').locator('select').selectOption('mid');
  await page.waitForFunction(() => window.__ps1!.face!.detail === 'mid');
  expect(await page.evaluate(() => window.__ps1!.face!.triangles)).toBe(280);
  await row('posterise atlas').locator('input[type=checkbox]').uncheck();
  expect(await page.evaluate(() => window.__ps1!.face!.readAtlas().levels)).toBe(256);
  await row('flat shading').locator('input[type=checkbox]').uncheck();
  expect(await page.evaluate(() => window.__ps1!.face!.detail)).toBe('mid');
  expect(errors).toEqual([]);
});

test('?view=model shows the live PS1 head: 298 triangles, skin-coloured pixels, a skin colour read from the atlas', async ({ page }) => {
  const errors = await openApp(page, 'delegate=cpu&view=model');
  await expect.poll(() => page.evaluate(() => window.__ps1!.face!.withFace), { timeout: 90_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__ps1!.face!.error)).toBeNull();
  // The hooks run while the model is drawn, so the head gets its first frame within a frame or two of the first face.
  await expect.poll(() => page.evaluate(() => window.__ps1!.head?.visible), { timeout: 15_000 }).toBe(true);
  const head = await page.evaluate(() => ({ triangles: window.__ps1!.head!.triangles, vertices: window.__ps1!.head!.vertices }));
  expect(head.triangles).toBe(298);
  expect(head.vertices).toBeGreaterThan(0);
  // the skin colour is read from the atlas within a few seconds and is plausibly skin (r > g > b, not black)
  await expect.poll(() => page.evaluate(() => window.__ps1!.head!.skin), { timeout: 10_000 }).not.toBeNull();
  const skin = (await page.evaluate(() => window.__ps1!.head!.skin))!;
  expect(skin).toHaveLength(3);
  expect(skin[0]).toBeGreaterThan(skin[2]);

  // The main view is the model: outside the inset (which holds the camera picture) there are skin-like pixels, not only the dark background.
  const pixels = await page.evaluate(() => {
    const r = window.__ps1!.readPixels();
    return { ...r, inset: window.__ps1!.inset!.low, factor: window.__ps1!.factor };
  });
  const data = Buffer.from(pixels.base64, 'base64');
  const rect = { x: pixels.inset.x * pixels.factor, y: pixels.inset.y * pixels.factor, w: pixels.inset.w * pixels.factor, h: pixels.inset.h * pixels.factor };
  let n = 0;
  let skinLike = 0;
  let dark = 0;
  for (let y = 0; y < pixels.height; y++) {
    for (let x = 0; x < pixels.width; x++) {
      if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) continue;
      const i = (y * pixels.width + x) * 4;
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      n++;
      if (r < 60 && g < 60 && b < 70) dark++;
      else if (r > 100 && r > g && g > b && r - b > 25) skinLike++;
    }
  }
  expect(skinLike / n).toBeGreaterThan(0.03);
  expect(dark / n).toBeGreaterThan(0.1); // still a background around the head
  expect(errors).toEqual([]);
});
