import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import '../../src/debug';

/**
 * Replay source end to end: tests/fixtures/replay.webm (the face fixture with scripted motion) is served through a
 * Playwright route (nothing test-only ships in dist) and played instead of the camera; no camera flags are set.
 */
const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/replay.webm');
const ROUTE = '/__fixture/replay.webm';

test.use({
  launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  viewport: { width: 400, height: 400 },
});
test.setTimeout(120_000);

/** Serve the fixture with Range support (the video element seeks and loops through range requests). */
async function serveFixture(page: Page): Promise<void> {
  const body = fs.readFileSync(FIXTURE);
  await page.route(`**${ROUTE}`, (route) => {
    const range = /^bytes=(\d*)-(\d*)$/.exec(route.request().headers()['range'] ?? '');
    const headers = { 'content-type': 'video/webm', 'accept-ranges': 'bytes' };
    if (!range) return route.fulfill({ status: 200, headers, body });
    const start = range[1] ? Number(range[1]) : 0;
    const end = Math.min(body.length - 1, range[2] ? Number(range[2]) : body.length - 1);
    return route.fulfill({
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}` },
      body: body.subarray(start, end + 1),
    });
  });
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // MediaPipe's TFLite logs "INFO: ..." through console.error; the missing-clip test expects the 404 resource error.
    if (m.type() === 'error' && !m.text().startsWith('INFO:') && !m.text().includes('404')) errors.push(m.text());
  });
  return errors;
}

test('replay source: ready, tracked, face found, mesh drawn', async ({ page }) => {
  await serveFixture(page);
  const errors = collectErrors(page);
  await page.goto(`./?source=replay&replay=${ROUTE}&delegate=cpu`);
  await page.waitForFunction(() => window.__ps1?.ready === true, undefined, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__ps1!.source)).toBe('replay');
  await expect.poll(() => page.evaluate(() => window.__ps1!.face!.withFace), { timeout: 90_000 }).toBeGreaterThan(0);
  const face = await page.evaluate(() => ({ ...window.__ps1!.face! }));
  expect(face.error).toBeNull();
  expect(face.visible).toBe(true);
  expect(face.triangles).toBeGreaterThan(0);
  // the live head is built for replay like for the camera
  await expect.poll(() => page.evaluate(() => !!window.__ps1!.head), { timeout: 10_000 }).toBe(true);
  expect(errors).toEqual([]);
});

test('replay source: a missing clip shows a friendly message', async ({ page }) => {
  collectErrors(page);
  await page.goto('./?source=replay&replay=/__fixture/nope.webm&delegate=cpu');
  const status = page.getByTestId('status');
  await expect(status).toContainText('Replay clip not found: /__fixture/nope.webm', { timeout: 30_000 });
  await expect(status).toContainText('Add public/replay/face.webm or pass ?replay=<url>.');
});

test('replay source: restart() seeks back to the first frame and keeps playing', async ({ page }) => {
  await serveFixture(page);
  collectErrors(page);
  await page.goto(`./?source=replay&replay=${ROUTE}&delegate=cpu`);
  await page.waitForFunction(() => window.__ps1?.ready === true, undefined, { timeout: 30_000 });
  const video = () => page.evaluate(() => {
    const v = document.querySelector('video')!;
    return { t: v.currentTime, paused: v.paused };
  });
  await expect.poll(async () => (await video()).t, { timeout: 15_000 }).toBeGreaterThan(1.5);
  const after = await page.evaluate(async () => {
    await window.__replay!.restart();
    const v = document.querySelector('video')!;
    return { t: v.currentTime, paused: v.paused };
  });
  expect(after.t).toBeLessThan(0.5);
  expect(after.paused).toBe(false);
});
