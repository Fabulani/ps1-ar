import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import '../../src/debug/trackingDebug';

// Chromium plays tests/fixtures/face.y4m (a real, public-domain face, looped at 30 fps) as the fake camera.
// The tracker is forced onto the CPU delegate: SwiftShader's GPU delegate is unreliable in headless runs.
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
});

test.setTimeout(90_000);

async function start(page: Page, query: string): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`debug/tracking.html?${query}`);
  await page.waitForFunction(() => window.__track?.ready === true || !!window.__track?.error, undefined, {
    timeout: 60_000,
  });
  const err = await page.evaluate(() => window.__track?.error);
  expect(err, 'tracker failed to start').toBeFalsy();
  return pageErrors;
}

const snap = (page: Page) => page.evaluate(() => ({ ...window.__track!, t: performance.now() }));

test('tracks a real face from the fake camera file (CPU delegate)', async ({ page }) => {
  const pageErrors = await start(page, 'delegate=cpu&hz=30');
  await page.waitForFunction(() => (window.__track?.withFace ?? 0) >= 8, undefined, { timeout: 60_000 });

  const s = await snap(page);
  expect(s.delegate).toBe('CPU');
  expect(s.faces).toBe(1);
  expect(s.landmarksCount).toBe(478);
  expect(s.detections).toBeGreaterThanOrEqual(8);
  expect(s.allInRange).toBe(true);
  expect(s.matrixOk).toBe(true);
  expect(s.lastMs).toBeGreaterThan(0);
  expect(s.lastMs).toBeLessThan(2000);
  // never more than one detection per presented video frame
  expect(s.duplicateRuns).toBe(0);
  expect(s.detections).toBeLessThanOrEqual(s.framesPresented);
  expect(pageErrors).toEqual([]);
});

test('detection rate follows the target Hz and the video frame rate', async ({ page }) => {
  await start(page, 'delegate=cpu&hz=5');
  await page.waitForFunction(() => (window.__track?.withFace ?? 0) >= 2, undefined, { timeout: 60_000 });
  const a = await snap(page);
  await page.waitForTimeout(2500);
  const b = await snap(page);
  const seconds = (b.t - a.t) / 1000;
  const runs = b.detections - a.detections;
  expect(runs).toBeGreaterThanOrEqual(5); // it keeps running
  expect(runs).toBeLessThanOrEqual(Math.ceil(5 * seconds) + 1); // but is throttled to ~5 Hz
  expect(b.duplicateRuns).toBe(0);
  expect(b.framesPresented - a.framesPresented).toBeGreaterThan(runs); // video frames outnumber detections
});
