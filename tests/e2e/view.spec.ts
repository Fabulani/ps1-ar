import { test, expect, type Page } from '@playwright/test';
import '../../src/debug';
import { grab, waitReady, type Frame } from './helpers';
import { ditherThreshold, quantiseChannel } from '../../src/psx/ditherQuantise';

/**
 * The 3D model view as an inset, with tap / M / ?view= swapping. The pattern source gives a deterministic background (flat
 * grey 128), the model scene's own background is the dark rgb(24, 24, 32). 320x240 viewport, rows=60 => factor 4, low-res
 * 80x60, inset 21 low-res px square at (57, 37) from the bottom left.
 */
const W = 320;
const H = 240;
const FACTOR = 4;
const LEVELS = 32;
const QUERY = 'source=pattern&pattern=flat&grey=128&rows=60';

test.use({ viewport: { width: W, height: H } });

type View = 'camera' | 'model';
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const view = (page: Page): Promise<View> => page.evaluate(() => window.__ps1!.view);
const inset = (page: Page) => page.evaluate(() => window.__ps1!.inset);

async function open(page: Page, extra = ''): Promise<void> {
  await page.goto(`./?${QUERY}${extra}`);
  await waitReady(page);
}

/** Canvas-pixel rect (bottom-left origin, like Frame) of a low-res rect. */
const px = (r: Rect, factor = FACTOR): Rect => ({ x: r.x * factor, y: r.y * factor, w: r.w * factor, h: r.h * factor });
const inside = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

function stats(f: Frame, keep: (x: number, y: number) => boolean) {
  let n = 0;
  let dark = 0;
  let sum = 0;
  for (let y = 0; y < f.height; y++) {
    for (let x = 0; x < f.width; x++) {
      if (!keep(x, y)) continue;
      const r = f.at(x, y, 0);
      const g = f.at(x, y, 1);
      const b = f.at(x, y, 2);
      n++;
      sum += (r + g + b) / 3;
      if (r < 50 && g < 50 && b < 60) dark++;
    }
  }
  return { n, darkShare: dark / n, mean: sum / n };
}

test.describe('model view inset', () => {
  test('reports the inset rect in low-res (bottom-left origin) and css (top-left origin) pixels', async ({ page }) => {
    await open(page, '&inset=1');
    expect(await page.evaluate(() => window.__ps1!.lowRes)).toEqual([80, 60]);
    expect(await inset(page)).toEqual({ low: { x: 57, y: 37, w: 21, h: 21 }, css: { x: 228, y: 8, w: 84, h: 84 } });
    expect(await view(page)).toBe('camera');
  });

  test('the inset is in portrait too', async ({ page }) => {
    await page.setViewportSize({ width: 240, height: 320 });
    await open(page, '&inset=1');
    expect(await page.evaluate(() => window.__ps1!.lowRes)).toEqual([48, 64]);
    expect(await inset(page)).toEqual({ low: { x: 29, y: 45, w: 17, h: 17 }, css: { x: 145, y: 10, w: 85, h: 85 } });
    await page.mouse.click(145 + 40, 10 + 40);
    expect(await view(page)).toBe('model');
    await page.mouse.click(30, 300); // bottom left: not the inset
    expect(await view(page)).toBe('model');
  });

  test('the pixels inside the inset rect differ from the inset-off picture and the pixels outside are identical', async ({ page }) => {
    await open(page, '&inset=0');
    expect(await inset(page)).toBeNull();
    const off = await grab(page);
    await page.evaluate(() => window.__ps1!.setInset(true));
    const on = await grab(page);
    const rect = px((await inset(page))!.low);
    expect(rect).toEqual({ x: 228, y: 148, w: 84, h: 84 });
    let differInside = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const same = [0, 1, 2].every((c) => on.at(x, y, c as 0 | 1 | 2) === off.at(x, y, c as 0 | 1 | 2));
        if (inside(rect, x, y)) {
          if (!same) differInside++;
        } else if (!same) {
          throw new Error(`pixel (${x}, ${y}) outside the inset changed`);
        }
      }
    }
    expect(differInside).toBeGreaterThan(0.8 * rect.w * rect.h); // grey 128 is replaced by the frame, the dark background and the model
    // switching it off again restores the old picture
    await page.evaluate(() => window.__ps1!.setInset(false));
    const again = await grab(page);
    expect(again.data.equals(off.data)).toBe(true);
  });

  test('the inset has a light 1 low-res pixel frame', async ({ page }) => {
    await open(page, '&inset=1');
    const f = await grab(page);
    const low = (await inset(page))!.low;
    const cell = (cx: number, cy: number) => [0, 1, 2].map((c) => f.at(cx * FACTOR + 1, cy * FACTOR + 1, c as 0 | 1 | 2));
    const light = (v: number[]) => v.every((c) => c > 200);
    for (const [cx, cy] of [[low.x, low.y], [low.x + low.w - 1, low.y + low.h - 1], [low.x + 10, low.y], [low.x, low.y + 10], [low.x + 10, low.y + low.h - 1], [low.x + low.w - 1, low.y + 10]] as const) {
      expect(light(cell(cx, cy)), `frame cell ${cx},${cy} = ${cell(cx, cy)}`).toBe(true);
    }
    // just outside the frame is the grey picture, just inside is the dark model background
    expect(cell(low.x - 1, low.y + 10)[0]).toBeGreaterThan(100);
    expect(cell(low.x - 1, low.y + 10)[0]).toBeLessThan(160);
    expect(cell(low.x + 1, low.y + 1)[0]).toBeLessThan(40);
  });

  test('the inset is dithered and quantised like the rest: the dark background follows the Bayer reference', async ({ page }) => {
    await open(page, '&inset=1');
    const f = await grab(page);
    const { low, } = (await inset(page))!;
    // the four corners of the picture inside the frame are background (the model is framed inside its sphere)
    const seen = new Set<number>();
    const want = [24, 24, 32];
    let checked = 0;
    for (const [x0, y0] of [[low.x + 1, low.y + 1], [low.x + low.w - 5, low.y + 1], [low.x + 1, low.y + low.h - 5], [low.x + low.w - 5, low.y + low.h - 5]] as const) {
      for (let cy = y0; cy < y0 + 4; cy++) {
        for (let cx = x0; cx < x0 + 4; cx++) {
          for (const ch of [0, 1, 2] as const) {
            const expected = Math.round(quantiseChannel(want[ch]! / 255, LEVELS, ditherThreshold(cx, cy)) * 255);
            const got = f.at(cx * FACTOR + 2, cy * FACTOR + 1, ch);
            expect(Math.abs(got - expected), `cell ${cx},${cy} ch ${ch}`).toBeLessThanOrEqual(1);
            if (ch === 0) seen.add(got);
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(4 * 16 * 3);
    expect(seen.size).toBe(2); // the pattern really varies: two levels around 2.9 steps
    // every channel of the whole inset lies on the 32-level grid, and cells are uniform
    const grid = Array.from({ length: LEVELS }, (_, k) => Math.round((k / (LEVELS - 1)) * 255));
    const r = px(low);
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        for (const ch of [0, 1, 2] as const) {
          const v = f.at(x, y, ch);
          if (!grid.some((g) => Math.abs(g - v) <= 1)) throw new Error(`inset pixel (${x},${y}) ch ${ch} = ${v} is off the grid`);
          const cellX = Math.floor(x / FACTOR) * FACTOR;
          const cellY = Math.floor(y / FACTOR) * FACTOR;
          if (v !== f.at(cellX, cellY, ch)) throw new Error(`inset cell of (${x},${y}) is not uniform`);
        }
      }
    }
  });

  test('the model is drawn: orange pixels near the middle of the inset, which turns with time', async ({ page }) => {
    await open(page, '&inset=1');
    const low = (await inset(page))!.low;
    const centre = async () => {
      const f = await grab(page);
      return [0, 1, 2].map((c) => f.at((low.x + 10) * FACTOR + 1, (low.y + 10) * FACTOR + 1, c as 0 | 1 | 2));
    };
    const [r, g, b] = await centre();
    expect(r!).toBeGreaterThan(110); // the placeholder is a flat orange: R well above B
    expect(r! - b!).toBeGreaterThan(60);
    expect(g!).toBeLessThan(r!);
    // the camera orbits: the picture inside the inset changes over a second or two
    const a = await grab(page);
    await page.waitForTimeout(1500);
    const c = await grab(page);
    const r0 = px(low);
    let diff = 0;
    for (let y = r0.y; y < r0.y + r0.h; y += FACTOR) for (let x = r0.x; x < r0.x + r0.w; x += FACTOR) if (a.at(x + 1, y + 1, 0) !== c.at(x + 1, y + 1, 0) || a.at(x + 1, y + 1, 1) !== c.at(x + 1, y + 1, 1)) diff++;
    expect(diff).toBeGreaterThan(3);
  });

  test('vertex snap and the snap grid apply to the model too', async ({ page }) => {
    await open(page, '&inset=1&snapRows=15&vertexSnap=1&affine=0');
    const r = px((await inset(page))!.low);
    const pair = await page.evaluate(() => {
      const on = window.__ps1!.readPixels();
      window.__ps1!.setParts({ vertexSnap: false });
      const off = window.__ps1!.readPixels();
      return { on: on.base64, off: off.base64 };
    });
    const on = Buffer.from(pair.on, 'base64');
    const off = Buffer.from(pair.off, 'base64');
    let inRect = 0;
    let outRect = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (on[i] === off[i] && on[i + 1] === off[i + 1] && on[i + 2] === off[i + 2]) continue;
        if (inside(r, x, y)) inRect++;
        else outRect++;
      }
    }
    expect(outRect).toBe(0);
    expect(inRect).toBeGreaterThan(8);
  });
});

test.describe('swapping the views', () => {
  test('tapping the inset swaps; the main area becomes the dark model background; the camera goes into the inset', async ({ page }) => {
    await open(page, '&inset=1');
    const before = await grab(page);
    const main = (f: Frame, r: Rect) => stats(f, (x, y) => !inside(r, x, y));
    const rect = px((await inset(page))!.low);
    expect(main(before, rect).mean).toBeGreaterThan(115); // grey 128
    expect(main(before, rect).darkShare).toBe(0);

    const css = (await inset(page))!.css;
    await page.mouse.click(css.x + css.w / 2, css.y + css.h / 2);
    expect(await view(page)).toBe('model');
    const after = await grab(page);
    const s = main(after, rect);
    expect(s.darkShare).toBeGreaterThan(0.4); // the model is a small part of the main view, the rest is its dark background
    expect(s.mean).toBeLessThan(100);
    // the camera (flat grey 128) is in the inset now, inside the frame
    const content = stats(after, (x, y) => inside({ x: rect.x + 2 * FACTOR, y: rect.y + 2 * FACTOR, w: rect.w - 4 * FACTOR, h: rect.h - 4 * FACTOR }, x, y));
    expect(content.mean).toBeGreaterThan(115);
    expect(content.mean).toBeLessThan(140);
    // the inset stays where it was
    expect(await inset(page)).toEqual({ low: { x: 57, y: 37, w: 21, h: 21 }, css: { x: 228, y: 8, w: 84, h: 84 } });

    // tapping it again swaps back
    await page.mouse.click(css.x + css.w / 2, css.y + css.h / 2);
    expect(await view(page)).toBe('camera');
  });

  test('taps outside the inset and drags do not swap', async ({ page }) => {
    await open(page, '&inset=1');
    await page.mouse.click(40, 200); // bottom left
    await page.mouse.click(300, 150); // right edge, below the inset
    await page.mouse.click(200, 20); // top, left of the inset
    expect(await view(page)).toBe('camera');
    // down in the inset, up 40 px away but still inside it: a drag, not a tap
    await page.mouse.move(240, 50);
    await page.mouse.down();
    await page.mouse.move(280, 50, { steps: 4 });
    await page.mouse.up();
    expect(await view(page)).toBe('camera');
    // down outside, up inside: not a tap either
    await page.mouse.move(100, 50);
    await page.mouse.down();
    await page.mouse.move(270, 50, { steps: 4 });
    await page.mouse.up();
    expect(await view(page)).toBe('camera');
    // a small wobble is still a tap
    await page.mouse.move(270, 50);
    await page.mouse.down();
    await page.mouse.move(272, 51);
    await page.mouse.up();
    expect(await view(page)).toBe('model');
  });

  test('key M swaps back and forth', async ({ page }) => {
    await open(page, '&inset=1');
    await page.keyboard.press('m');
    expect(await view(page)).toBe('model');
    await page.keyboard.press('M');
    expect(await view(page)).toBe('camera');
  });

  test('?view=model starts swapped', async ({ page }) => {
    await open(page, '&view=model');
    expect(await view(page)).toBe('model');
    expect(await inset(page)).not.toBeNull();
    const f = await grab(page);
    const rect = px((await inset(page))!.low);
    expect(stats(f, (x, y) => !inside(rect, x, y)).darkShare).toBeGreaterThan(0.4);
    await page.keyboard.press('m');
    expect(await view(page)).toBe('camera');
    expect(stats(await grab(page), (x, y) => !inside(rect, x, y)).darkShare).toBe(0);
  });

  test('setView drives the same state, and the panel toggle switches the inset off (back to the camera) and on', async ({ page }) => {
    await open(page, '&inset=1');
    await page.evaluate(() => window.__ps1!.setView('model'));
    expect(await view(page)).toBe('model');
    await page.locator('.lil-gui.lil-root > .lil-title').click(); // the panel starts collapsed on a small screen
    const toggle = page.locator('.lil-gui.lil-root .lil-controller', { hasText: 'model inset' }).locator('input[type=checkbox]');
    await expect(toggle).toBeChecked();
    await toggle.click();
    expect(await inset(page)).toBeNull();
    expect(await view(page)).toBe('camera');
    const f = await grab(page);
    expect(stats(f, () => true).darkShare).toBe(0);
    await page.keyboard.press('m'); // nothing to swap to
    expect(await view(page)).toBe('camera');
    await toggle.click();
    expect(await inset(page)).not.toBeNull();
    await expect(toggle).toBeChecked();
  });

  test('the panel title lists the M key and the panel sits left, off the inset', async ({ page }) => {
    await open(page, '&inset=1');
    await expect(page.locator('.lil-gui.lil-root > .lil-title')).toContainText('M');
    const box = (await page.locator('.lil-gui.lil-root').boundingBox())!;
    expect(box.x).toBeLessThan(20);
  });

  test('the pattern source has no inset unless asked (the other specs read whole-screen pixels)', async ({ page }) => {
    await page.goto(`./?${QUERY}`);
    await waitReady(page);
    expect(await inset(page)).toBeNull();
  });
});
