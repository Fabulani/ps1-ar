import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import '../../src/debug';
import { waitReady } from './helpers';

/**
 * Frame-time overlay, CSV export and benchmark runs, on the deterministic pattern source (no face, so the tracking
 * columns stay empty there) with a tiny canvas so frames are quick; `?benchSeconds=1` keeps every run short.
 */
const QUERY = 'source=pattern&pattern=flat&grey=128&rows=60&benchSeconds=1';
const overlay = (page: Page) => page.getByTestId('perf-overlay');

// The camera plays tests/fixtures/face.y4m (only the "with a face" test below uses it; the pattern source ignores it).
const FACE_FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/face.y4m');

test.use({
  viewport: { width: 320, height: 240 },
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${FACE_FIXTURE}`,
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.setTimeout(90_000);

async function open(page: Page, extra = '', base = QUERY): Promise<void> {
  await page.goto(`./?${base}${extra}`);
  await waitReady(page);
}

/** Open the panel (it starts collapsed on a small screen) and its "perf" folder. */
async function openPerfFolder(page: Page): Promise<void> {
  const root = page.locator('.lil-gui.lil-root');
  if ((await root.getAttribute('class'))?.includes('lil-closed')) await root.locator('> .lil-title').click();
  await root.locator('.lil-gui .lil-title', { hasText: /^perf$/ }).click();
}

const parts = (page: Page) => page.evaluate(() => window.__ps1!.parts);
const lines = (csv: string): string[] => csv.split('\n').filter((l) => l !== '');
const dataRows = (csv: string): string[][] => lines(csv).filter((l) => !l.startsWith('#')).map((l) => l.split(','));
const comments = (csv: string): string[] => lines(csv).filter((l) => l.startsWith('#'));

test.describe('overlay', () => {
  test('is off by default; ?perf=1 starts it on and it shows numbers after about a second', async ({ page }) => {
    await open(page);
    await expect(overlay(page)).toBeHidden();
    await page.goto(`./?${QUERY}&perf=1`);
    await waitReady(page);
    await expect(overlay(page)).toBeVisible();
    await expect(overlay(page)).toHaveText(/frame\s+\d+\.\d\d \/ \d+\.\d\d ms/, { timeout: 5000 });
    const text = (await overlay(page).textContent()) ?? '';
    expect(text).toMatch(/render cpu\s+\d+\.\d\d \/ \d+\.\d\d ms/);
    expect(text).toMatch(/fps \d+\.\d/);
    expect(text).toMatch(/drops \d+/);
    // no face on the pattern source: tracking has no numbers
    expect(text).toContain('track n/a');
    const mode = await page.evaluate(() => window.__ps1!.perf.mode);
    expect(['gpu-timer', 'cpu']).toContain(mode);
    expect(text).toContain(`timer ${mode}`);
    if (mode === 'cpu') expect(text).toContain('gpu n/a');
  });

  test('key T toggles it, and the panel checkbox follows', async ({ page }) => {
    await open(page);
    await expect(overlay(page)).toBeHidden();
    await page.keyboard.press('t');
    await expect(overlay(page)).toBeVisible();
    await page.keyboard.press('T');
    await expect(overlay(page)).toBeHidden();
    await page.keyboard.press('t');
    await expect(overlay(page)).toBeVisible();
    // the "perf" folder's checkbox shows the same state
    await openPerfFolder(page);
    const box = page.locator('.lil-gui .lil-controller', { hasText: 'T overlay' }).locator('input[type=checkbox]');
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(overlay(page)).toBeHidden();
  });

  test('sits at the bottom left, clear of the top left panel and the top right inset', async ({ page }) => {
    await open(page, '&perf=1&inset=1');
    const o = (await overlay(page).boundingBox())!;
    const panel = (await page.locator('.lil-gui.lil-root').boundingBox())!;
    const inset = (await page.evaluate(() => window.__ps1!.inset))!;
    expect(o.x).toBeLessThan(20);
    expect(o.y + o.height).toBeGreaterThan(240 - 20);
    expect(o.y).toBeGreaterThan(panel.y + panel.height - 1);
    expect(o.x + o.width).toBeLessThan(inset.css.x);
  });
});

test.describe('a run', () => {
  test('?benchSeconds=1 and run(): a CSV with the metadata header, many rows and a summary block, downloaded as a file', async ({ page }) => {
    await open(page);
    const [download, csv] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => window.__ps1!.perf.run()),
    ]);
    expect(csv).toBeTruthy();
    expect(download.suggestedFilename()).toMatch(/^ps1ar-run-\d{8}T\d{6}Z\.csv$/);
    expect(fs.readFileSync((await download.path())!, 'utf8')).toBe(csv);
    expect(await page.evaluate(() => window.__ps1!.perf.lastCsv)).toBe(csv);
    expect(await page.evaluate(() => window.__ps1!.perf.running)).toBe(false);

    const c = comments(csv!);
    for (const key of ['date', 'user_agent', 'screen', 'dpr', 'canvas_css', 'video', 'low_res', 'preset', 'parts', 'face_options', 'delegate', 'timer_mode', 'source', 'variant', 'warmup_s', 'duration_s']) {
      expect(c.some((l) => l.startsWith(`# ${key}: `)), key).toBe(true);
    }
    expect(c).toContain('# source: pattern');
    expect(c).toContain('# variant: run');
    expect(c).toContain('# duration_s: 1');
    const mode = await page.evaluate(() => window.__ps1!.perf.mode);
    expect(c).toContain(`# timer_mode: ${mode}`);
    expect(JSON.parse(c.find((l) => l.startsWith('# parts: '))!.slice(9))).toMatchObject({ rows: 60 });

    const rows = dataRows(csv!);
    expect(rows[0]).toEqual(['variant', 'frame', 't_ms', 'frame_ms', 'track_ms', 'render_cpu_ms', 'gpu_ms', 'detected', 'dropped']);
    expect(rows.length - 1).toBeGreaterThanOrEqual(10);
    for (const r of rows.slice(1)) {
      expect(r[0]).toBe('run');
      expect(Number(r[3])).toBeGreaterThan(0); // frame_ms
      expect(Number(r[5])).toBeGreaterThanOrEqual(0); // render_cpu_ms
      expect(r[4]).toBe(''); // no tracking on the pattern source
    }
    const summary = c.filter((l) => l.startsWith('# summary run '));
    expect(summary.length).toBeGreaterThanOrEqual(5);
    expect(summary.some((l) => /frame_ms p50=\d+\.\d+ p95=\d+\.\d+/.test(l))).toBe(true);
    expect(summary.some((l) => /fps=\d+\.\d+ tracking_fps=\d+\.\d+ frames=\d+ drops=\d+/.test(l))).toBe(true);
    expect(c[c.length - 1]!.startsWith('# summary ')).toBe(true);
  });

  test('runVariants(): one CSV with all four variants, settings change during the run and are restored afterwards', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 480 }); // 480 rows need a screen that tall, else the pixel factor stays 1 for both
    await open(page, '', 'source=pattern&pattern=flat&grey=128&rows=100&dither=0&benchSeconds=1');
    const before = await parts(page);
    expect(before.rows).toBe(100);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => void window.__ps1!.perf.runVariants()),
      (async () => {
        // while it runs: progress is exposed and the variant's rows are in place
        await page.waitForFunction(() => window.__ps1!.perf.progress?.variant === 'rows480-track');
        const mid = await page.evaluate(() => ({ p: window.__ps1!.perf.progress, rows: window.__ps1!.parts.rows, running: window.__ps1!.perf.running }));
        expect(mid.running).toBe(true);
        expect(mid.rows).toBe(480);
        expect(mid.p).toMatchObject({ index: 1, count: 4 });
        expect(mid.p!.totalS).toBeCloseTo(4.8, 5);
      })(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^ps1ar-variants-\d{8}T\d{6}Z\.csv$/);
    await page.waitForFunction(() => !window.__ps1!.perf.running);
    expect(await parts(page)).toEqual(before);
    expect(await page.evaluate(() => window.__ps1!.perf.progress)).toBeNull();

    const csv = (await page.evaluate(() => window.__ps1!.perf.lastCsv))!;
    const labels = ['rows240-track', 'rows480-track', 'rows240-notrack', 'rows480-notrack'];
    const rows = dataRows(csv).slice(1);
    for (const label of labels) {
      expect(rows.filter((r) => r[0] === label).length, label).toBeGreaterThanOrEqual(5);
      expect(comments(csv).filter((l) => l.startsWith(`# summary ${label} `)).length, label).toBeGreaterThanOrEqual(5);
    }
    expect([...new Set(rows.map((r) => r[0]))]).toEqual(labels); // in order
    const c = comments(csv);
    expect(c).toContain('# variant: variants');
    expect(c).toContain('# run rows480-notrack tracking: off');
    expect(c.find((l) => l.startsWith('# run rows480-track parts: '))).toContain('"rows":480');
    // the low-res target differs between 240 and 480 rows
    const lowRes = (label: string) => c.find((l) => l.startsWith(`# run ${label} low_res: `))?.split(': ')[1];
    expect(lowRes('rows240-track')).toBeTruthy();
    expect(lowRes('rows480-track')).toBeTruthy();
    expect(lowRes('rows240-track')).not.toBe(lowRes('rows480-track'));
  });

  test('cancel(): stops, restores the settings, resolves null and leaves lastCsv alone', async ({ page }) => {
    await open(page, '', 'source=pattern&pattern=flat&grey=128&rows=60&dither=0&benchSeconds=5');
    const before = await parts(page);
    const result = page.evaluate(() => window.__ps1!.perf.runVariants());
    await page.waitForFunction(() => window.__ps1!.perf.progress?.variant === 'rows480-track', undefined, { timeout: 30_000 });
    expect((await parts(page)).rows).toBe(480);
    await page.evaluate(() => window.__ps1!.perf.cancel());
    expect(await result).toBeNull();
    expect(await parts(page)).toEqual(before);
    expect(await page.evaluate(() => window.__ps1!.perf.running)).toBe(false);
    expect(await page.evaluate(() => window.__ps1!.perf.lastCsv)).toBeNull();
  });

  test('the panel buttons run it and show progress', async ({ page }) => {
    await open(page);
    await openPerfFolder(page);
    const progress = page.locator('.lil-gui .lil-controller', { hasText: 'progress' }).locator('input');
    await expect(progress).toHaveValue('idle');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'run 1 s' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^ps1ar-run-/);
    await expect(progress).toHaveValue(/^done: ps1ar-run-/);
    await expect(page.getByRole('button', { name: 'run variants (4 s)' })).toBeVisible();
  });
});

test.describe('with a face', () => {
  test.use({ viewport: { width: 400, height: 400 } });

  test('track variants have detections with times, notrack variants have none, and tracking is back on afterwards', async ({ page }) => {
    test.setTimeout(150_000);
    await page.goto('./?delegate=cpu&benchSeconds=2&perf=1');
    await waitReady(page);
    await expect.poll(() => page.evaluate(() => window.__ps1!.face!.withFace), { timeout: 90_000 }).toBeGreaterThan(0);
    const csv = (await page.evaluate(() => window.__ps1!.perf.runVariants()))!;
    const rows = dataRows(csv).slice(1);
    const detected = (label: string) => rows.filter((r) => r[0] === label && r[7] === '1');
    for (const label of ['rows240-track', 'rows480-track']) {
      const d = detected(label);
      expect(d.length, label).toBeGreaterThan(0);
      for (const r of d) expect(Number(r[4]), label).toBeGreaterThan(0); // track_ms
      expect(comments(csv).find((l) => l.startsWith(`# summary ${label} track_ms`)), label).not.toContain('n=0');
    }
    for (const label of ['rows240-notrack', 'rows480-notrack']) {
      expect(rows.filter((r) => r[0] === label).length, label).toBeGreaterThan(0);
      expect(detected(label).length, label).toBe(0);
      expect(comments(csv).find((l) => l.startsWith(`# summary ${label} track_ms`)), label).toContain('n=0');
    }
    expect(comments(csv)).toContain('# delegate: CPU');
    expect(comments(csv)).toContain('# source: camera');
    // tracking resumes after the run
    const n = await page.evaluate(() => window.__ps1!.face!.detections);
    await expect.poll(() => page.evaluate(() => window.__ps1!.face!.detections), { timeout: 20_000 }).toBeGreaterThan(n);
    // and the overlay shows tracking numbers
    await expect(overlay(page)).toHaveText(/track\s+\d+\.\d\d \/ \d+\.\d\d ms/, { timeout: 10_000 });
  });
});
