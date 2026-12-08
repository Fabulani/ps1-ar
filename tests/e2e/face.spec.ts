import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import '../../src/debug';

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
}

/** Two readbacks of the SAME video frame (one synchronous task), the second with the mesh hidden. */
async function grabOnOff(page: Page): Promise<Pair> {
  const r = await page.evaluate(() => {
    const on = window.__ps1!.readPixels();
    window.__ps1!.face!.set({ showMesh: false });
    const off = window.__ps1!.readPixels();
    window.__ps1!.face!.set({ showMesh: true });
    return { width: on.width, height: on.height, on: on.base64, off: off.base64 };
  });
  return { width: r.width, height: r.height, on: Buffer.from(r.on, 'base64'), off: Buffer.from(r.off, 'base64') };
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
  expect(face.triangles).toBeGreaterThanOrEqual(200);
  expect(face.triangles).toBeLessThanOrEqual(350);
  expect(face.vertices).toBeGreaterThanOrEqual(120);
  expect(face.vertices).toBeLessThanOrEqual(200);
  expect(face.detections).toBeGreaterThanOrEqual(1);
  expect(face.withFace).toBeGreaterThanOrEqual(1);
  expect(face.bakes).toBeGreaterThanOrEqual(1);
  expect(face.atlasSize).toBe(128);
  expect(face.bounds).not.toBeNull();
  const [minX, minY, maxX, maxY] = face.bounds!;
  // a face of sensible size, roughly centred in the frame
  expect(maxX - minX).toBeGreaterThan(0.3);
  expect(maxY - minY).toBeGreaterThan(0.3);
  expect((minX + maxX) / 2).toBeGreaterThan(-0.5);
  expect((minX + maxX) / 2).toBeLessThan(0.5);

  // The face region of the canvas differs with the mesh on and off; everything else is identical.
  const pair = await grabOnOff(page);
  const rect = toRect(face.bounds!, pair.width, pair.height, 6);
  const inside = compare(pair, rect);
  expect(inside.count).toBeGreaterThan(10_000);
  expect(inside.mean, 'mean difference inside the face').toBeGreaterThan(4);
  expect(inside.share, 'share of changed pixels inside the face').toBeGreaterThan(0.3);
  const outside = compare(pair, { x0: 0, y0: 0, x1: pair.width, y1: Math.max(1, rect.y0 - 8) });
  expect(outside.mean, 'above the face').toBe(0);
  expect(errors).toEqual([]);
});

for (const [width, height] of [[400, 400], [300, 480]] as const) {
  // 400x400 shows the whole square video; 300x480 (portrait) crops its sides, like a phone does.
  test(`the mesh stays glued to the camera picture (${width}x${height}): affine mapping, no snap, no lighting reproduces the video`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors = await openApp(page, 'delegate=cpu&preset=OFF');
    await waitForFace(page);
    await page.evaluate(() => {
      window.__ps1!.setParts({ vertexSnap: false, affine: 1 });
      window.__ps1!.face!.set({ lighting: false, atlasSize: 256 });
    });
    // let the bigger atlas bake from a new result
    const before = await page.evaluate(() => window.__ps1!.face!.bakes);
    await page.waitForFunction((n) => window.__ps1!.face!.bakes > n, before, { timeout: 30_000 });
    const bounds = await page.evaluate(() => window.__ps1!.face!.bounds!);
    const pair = await grabOnOff(page);
    const rect = toRect(bounds, pair.width, pair.height, 10);
    const inside = compare(pair, rect, 40);
    expect(inside.count).toBeGreaterThan(10_000);
    // Atlas resampling blurs a little, but a misplaced, flipped or mirrored mesh would differ by far more.
    expect(inside.mean, 'mean difference inside the face').toBeLessThan(9);
    expect(inside.share, 'share of pixels off by more than 40').toBeLessThan(0.05);
    expect(errors).toEqual([]);
  });
}
