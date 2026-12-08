import { test, expect } from '@playwright/test';
import { grab, waitReady, type Frame } from './helpers';

function lumaVariance(f: Frame): number {
  let sum = 0;
  let sumSq = 0;
  const n = f.width * f.height;
  for (let i = 0; i < n; i++) {
    const l = (f.data[i * 4]! + f.data[i * 4 + 1]! + f.data[i * 4 + 2]!) / 3;
    sum += l;
    sumSq += l * l;
  }
  return sumSq / n - (sum / n) ** 2;
}

// Chromium runs with --use-fake-device-for-media-stream / --use-fake-ui-for-media-stream (playwright.config.ts).
test('camera source: fake media stream reaches ready with no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    // The face tracker starts in the background and MediaPipe reports "INFO: Created TensorFlow Lite XNNPACK delegate"
    // through console.error; that is a log line, not an error.
    if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text());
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
  expect(errors).toEqual([]);
});

test('camera source: the canvas shows the video, not a flat clear colour', async ({ page }) => {
  await page.goto('./');
  await waitReady(page);
  await expect.poll(async () => lumaVariance(await grab(page)), { timeout: 10_000 }).toBeGreaterThan(0);
});

test('camera source: rotating keeps the target, factor and cells consistent', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 240 });
  await page.goto('./?rows=60');
  await waitReady(page);
  expect(await page.evaluate(() => ({ f: window.__ps1!.factor, l: window.__ps1!.lowRes }))).toEqual({ f: 4, l: [80, 60] });
  await page.setViewportSize({ width: 240, height: 320 });
  await page.waitForFunction(() => window.__ps1!.lowRes[0] === 48);
  expect(await page.evaluate(() => ({ f: window.__ps1!.factor, l: window.__ps1!.lowRes }))).toEqual({ f: 5, l: [48, 64] });
  const f = await grab(page);
  expect([f.width, f.height]).toEqual([240, 320]);
  for (let cy = 0; cy < 64; cy++) {
    for (let cx = 0; cx < 48; cx++) {
      for (const ch of [0, 1, 2] as const) {
        const ref = f.at(cx * 5, cy * 5, ch);
        for (let d = 1; d < 5; d++) {
          if (f.at(cx * 5 + d, cy * 5 + d, ch) !== ref) throw new Error(`cell ${cx},${cy} ch ${ch} is not uniform`);
        }
      }
    }
  }
  expect(lumaVariance(f)).toBeGreaterThan(0);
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
