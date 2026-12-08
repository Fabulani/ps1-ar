import { test, expect } from '@playwright/test';
import { grab, waitReady, type Frame } from './helpers';
import { quantiseChannel, ditherThreshold } from '../../src/psx/ditherQuantise';
import { computeDrawingSize } from '../../src/render/canvasSize';
import { coverFit, videoToNdc, type VideoFit } from '../../src/render/coverFit';

/**
 * Shader pixel tests: the screen pass (nearest cell sample + Bayer dither + quantise) is read back
 * from the canvas and compared against the TypeScript reference. Tolerance is 1/255 for 8-bit rounding.
 * 320x240 viewport, rows=60 => factor 4, low-res target 80x60.
 */
const W = 320;
const H = 240;
const FACTOR = 4;
const LEVELS = 32;

const expectedByte = (c: number, cellX: number, cellY: number, dither: boolean, levels = LEVELS) =>
  Math.round(quantiseChannel(c, levels, dither ? ditherThreshold(cellX, cellY) : 0) * 255);

function levelGridBytes(levels: number): number[] {
  return Array.from({ length: levels }, (_, k) => Math.round((k / (levels - 1)) * 255));
}

function nearGrid(v: number, grid: number[]): boolean {
  return grid.some((g) => Math.abs(g - v) <= 1);
}

test.describe('screen pass shader', () => {
  test.use({ viewport: { width: W, height: H } });

  test('reports factor and low-res size', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=RETRO_PLUS&rows=60');
    await waitReady(page);
    const dbg = await page.evaluate(() => ({ f: window.__ps1!.factor, l: window.__ps1!.lowRes, s: window.__ps1!.source }));
    expect(dbg).toEqual({ f: FACTOR, l: [80, 60], s: 'pattern' });
  });

  test('(a) every output channel lies on the quantisation grid', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=RETRO_PLUS&rows=60');
    await waitReady(page);
    const f = await grab(page);
    expect(f.width).toBe(W);
    expect(f.height).toBe(H);
    const grid = levelGridBytes(LEVELS);
    const seen = new Set<number>();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        for (const ch of [0, 1, 2] as const) {
          const v = f.at(x, y, ch);
          seen.add(v);
          if (!nearGrid(v, grid)) throw new Error(`pixel (${x},${y}) ch ${ch} = ${v} is off the ${LEVELS}-level grid`);
        }
      }
    }
    // The ramp must actually exercise many levels, not just 0 and 255.
    expect(seen.size).toBeGreaterThan(20);
  });

  test('(b) pixels within one low-res cell are identical', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=RETRO_PLUS&rows=60');
    await waitReady(page);
    expectCellsUniform(await grab(page), FACTOR);
  });

  test('(b2) cells stay uniform when the screen is not a multiple of the factor', async ({ page }) => {
    await page.setViewportSize({ width: 331, height: 247 });
    await page.goto('./?source=pattern&pattern=ramp&preset=RETRO_PLUS&rows=60');
    await waitReady(page);
    const dbg = await page.evaluate(() => ({ f: window.__ps1!.factor, l: window.__ps1!.lowRes }));
    expect(dbg).toEqual({ f: 4, l: [83, 62] }); // ceil(331/4), ceil(247/4)
    expectCellsUniform(await grab(page), 4);
  });

  test('(c) dither pattern of a flat mid-tone matches the TS reference', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=flat&grey=128&preset=RETRO_PLUS&rows=60');
    await waitReady(page);
    const f = await grab(page);
    const c = 128 / 255;
    const block: number[] = [];
    for (let cy = 0; cy < 4; cy++) {
      for (let cx = 0; cx < 4; cx++) {
        const want = expectedByte(c, cx, cy, true);
        for (const ch of [0, 1, 2] as const) {
          const got = f.at(cx * FACTOR + 1, cy * FACTOR + 2, ch);
          expect(Math.abs(got - want), `cell (${cx},${cy}) ch ${ch}`).toBeLessThanOrEqual(1);
        }
        block.push(f.at(cx * FACTOR, cy * FACTOR, 0));
      }
    }
    // Two distinct levels around 15.56 steps -> the dither really varies.
    expect(new Set(block).size).toBe(2);
    // Whole screen follows the 4x4 tiling by low-res cell.
    for (let y = 0; y < H; y += 7) {
      for (let x = 0; x < W; x += 5) {
        const want = expectedByte(c, Math.floor(x / FACTOR), Math.floor(y / FACTOR), true);
        expect(Math.abs(f.at(x, y, 1) - want)).toBeLessThanOrEqual(1);
      }
    }
  });

  test('(c2) with dither off the output is plain rounding', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=flat&grey=128&preset=RETRO_PLUS&rows=60');
    await waitReady(page);
    await page.evaluate(() => window.__ps1!.setParts({ dither: false }));
    const f = await grab(page);
    const want = expectedByte(128 / 255, 0, 0, false);
    for (let y = 0; y < H; y += 9) for (let x = 0; x < W; x += 9) expect(Math.abs(f.at(x, y, 0) - want)).toBeLessThanOrEqual(1);
  });

  test('(c3) colour space is not double converted: grey 200 at 256 levels stays 200', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=flat&grey=200&preset=RETRO&rows=60');
    await waitReady(page);
    const f = await grab(page);
    for (let y = 0; y < H; y += 11) for (let x = 0; x < W; x += 11) {
      for (const ch of [0, 1, 2] as const) expect(Math.abs(f.at(x, y, ch) - 200)).toBeLessThanOrEqual(1);
    }
  });

  test('levels follow colorLevels (8 levels)', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=RETRO_PLUS&rows=60&levels=8');
    await waitReady(page);
    const f = await grab(page);
    const grid = levelGridBytes(8);
    for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) expect(nearGrid(f.at(x, y, 0), grid)).toBe(true);
  });

  test('pixelate off renders at full resolution', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=OFF');
    await waitReady(page);
    const dbg = await page.evaluate(() => ({ f: window.__ps1!.factor, l: window.__ps1!.lowRes }));
    expect(dbg).toEqual({ f: 1, l: [W, H] });
  });

  test('nearest off smooths the upscale (cells are no longer uniform)', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=RETRO&rows=60');
    await waitReady(page);
    const f = await grab(page);
    const row = Array.from({ length: FACTOR * 8 }, (_, x) => f.at(x + 40, 100, 0));
    const distinct = new Set(row).size;
    expect(distinct).toBeGreaterThan(8); // a stair-step of 8 cells would give at most 8
  });
});

/**
 * Ramp pattern (src/input/PatternSource.ts drawRamp), canvas rows counted from the TOP:
 * R = x / (w - 1) * 255 grows to the right, G = y / (h - 1) * 255 grows downward.
 * Frame.at() counts y from the BOTTOM, so G is high at small GL y and low at large GL y.
 */
const SRC_W = 640;
const SRC_H = 480;
const rampR = (texU: number) => Math.min(255, Math.max(0, ((texU * SRC_W - 0.5) / (SRC_W - 1)) * 255));

test.describe('orientation, mirror and cover fit (preset OFF: 1 screen px = 1 target px)', () => {
  test.use({ viewport: { width: W, height: H } });

  test('unmirrored: R grows left to right, G grows top to bottom', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=OFF');
    await waitReady(page);
    const f = await grab(page);
    const mid = H >> 1;
    expect(f.at(2, mid, 0)).toBeLessThan(f.at(W - 3, mid, 0));
    expect(f.at(2, mid, 0)).toBeLessThan(8);
    expect(f.at(W - 3, mid, 0)).toBeGreaterThan(247);
    // GL y counts from the bottom: the bottom row shows the high G values of the last canvas row.
    expect(f.at(W >> 1, 2, 1)).toBeGreaterThan(f.at(W >> 1, H - 3, 1));
    expect(f.at(W >> 1, 2, 1)).toBeGreaterThan(247);
    expect(f.at(W >> 1, H - 3, 1)).toBeLessThan(8);
  });

  test('mirror=1 reverses R only', async ({ page }) => {
    await page.goto('./?source=pattern&pattern=ramp&preset=OFF&mirror=1');
    await waitReady(page);
    const f = await grab(page);
    const mid = H >> 1;
    expect(f.at(2, mid, 0)).toBeGreaterThan(247);
    expect(f.at(W - 3, mid, 0)).toBeLessThan(8);
    expect(f.at(W >> 1, 2, 1)).toBeGreaterThan(f.at(W >> 1, H - 3, 1)); // G unchanged
  });

  test.describe('portrait', () => {
    test.use({ viewport: { width: 240, height: 320 } });
    for (const mirror of [0, 1]) {
      test(`cover-fit crops the sides of a 4:3 source (mirror=${mirror})`, async ({ page }) => {
        await page.goto(`./?source=pattern&pattern=ramp&preset=OFF&mirror=${mirror}`);
        await waitReady(page);
        const f = await grab(page);
        expect([f.width, f.height]).toEqual([240, 320]);
        const sx = coverFit(SRC_W / SRC_H, 240 / 320).x; // 0.5625: only the middle 56% of the width is visible
        const uvAt = (px: number) => {
          const s = 0.5 + ((px + 0.5) / 240 - 0.5) * sx;
          return mirror ? 1 - s : s;
        };
        const mid = 160;
        for (const px of [0, 120, 239]) {
          expect(Math.abs(f.at(px, mid, 0) - rampR(uvAt(px))), `R at x=${px}`).toBeLessThanOrEqual(3);
        }
        // A cropped (not squashed) image never reaches the ramp's extremes at the screen edges.
        const edge = mirror ? f.at(239, mid, 0) : f.at(0, mid, 0);
        expect(edge).toBeGreaterThan(40);
        expect(edge).toBeLessThan(70);
        // Full height is visible: G spans the whole ramp.
        expect(f.at(120, 1, 1)).toBeGreaterThan(245);
        expect(f.at(120, 318, 1)).toBeLessThan(10);
      });
    }
  });

  for (const [vw, vh] of [[320, 240], [240, 320], [400, 200]] as const) {
    for (const mirror of [0, 1]) {
      test(`videoToNdc lands on the background pixel it describes (${vw}x${vh}, mirror=${mirror})`, async ({ page }) => {
        await page.setViewportSize({ width: vw, height: vh });
        await page.goto(`./?source=pattern&pattern=ramp&preset=OFF&mirror=${mirror}`);
        await waitReady(page);
        const f = await grab(page);
        const fit = await page.evaluate(() => (window.__ps1 as unknown as { videoFit: VideoFit }).videoFit);
        const expected = coverFit(SRC_W / SRC_H, vw / vh);
        expect(fit.mirror).toBe(mirror === 1);
        expect(fit.scale.x).toBeCloseTo(expected.x);
        expect(fit.scale.y).toBeCloseTo(expected.y);
        // The ramp encodes the source position in colour: R = u * 255, G = v * 255 (v from the top).
        let checked = 0;
        for (const u of [0.3, 0.5, 0.7]) {
          for (const v of [0.35, 0.5, 0.65]) {
            const ndc = videoToNdc(u, v, fit);
            const px = Math.floor((ndc.x * 0.5 + 0.5) * vw);
            const py = Math.floor((ndc.y * 0.5 + 0.5) * vh); // GL row from the bottom
            if (px < 0 || px >= vw || py < 0 || py >= vh) continue;
            checked++;
            expect(Math.abs(f.at(px, py, 0) - u * 255), `R at u=${u} v=${v}`).toBeLessThanOrEqual(3);
            expect(Math.abs(f.at(px, py, 1) - v * 255), `G at u=${u} v=${v}`).toBeLessThanOrEqual(3);
          }
        }
        expect(checked).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

for (const dpr of [1.1, 1.33, 1.8]) {
  test.describe(`fractional devicePixelRatio ${dpr}`, () => {
    test.use({ viewport: { width: 331, height: 247 }, deviceScaleFactor: dpr });
    test('drawing buffer equals computeDrawingSize exactly', async ({ page }) => {
      await page.goto('./?source=pattern&pattern=ramp&preset=OFF');
      await waitReady(page);
      expect(await page.evaluate(() => window.devicePixelRatio)).toBeCloseTo(dpr);
      const want = computeDrawingSize(331, 247, dpr);
      const f = await grab(page);
      expect([f.width, f.height]).toEqual([want.width, want.height]);
      const css = await page.evaluate(() => {
        const r = document.querySelector('canvas#app')!.getBoundingClientRect();
        return [r.width, r.height];
      });
      expect(css).toEqual([331, 247]); // CSS size stays the viewport
    });
  });
}

function expectCellsUniform(f: Frame, factor: number): void {
  for (let cy = 0; cy * factor < f.height; cy++) {
    for (let cx = 0; cx * factor < f.width; cx++) {
      for (const ch of [0, 1, 2] as const) {
        const ref = f.at(cx * factor, cy * factor, ch);
        for (let dy = 0; dy < factor && cy * factor + dy < f.height; dy++) {
          for (let dx = 0; dx < factor && cx * factor + dx < f.width; dx++) {
            if (f.at(cx * factor + dx, cy * factor + dy, ch) !== ref) {
              throw new Error(`cell (${cx},${cy}) ch ${ch} is not uniform at offset (${dx},${dy})`);
            }
          }
        }
      }
    }
  }
}

