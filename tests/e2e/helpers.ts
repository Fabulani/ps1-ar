import type { Page } from '@playwright/test';
import '../../src/debug';

/** URL parameters that switch every look part off: full resolution, bilinear, no dither, no colour reduction, no snap, no affine. */
export const PARTS_OFF = 'pixelate=0&nearest=0&dither=0&colorReduce=0&vertexSnap=0&affine=0';
/** Pixelated (rows come from ?rows=) but otherwise plain: bilinear upscale, no dither, no colour reduction, no snap, no affine. */
export const PARTS_PLAIN_PIXELS = 'nearest=0&dither=0&colorReduce=0&vertexSnap=0&affine=0';

export async function waitReady(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__ps1?.ready === true, undefined, { timeout: 20_000 });
}

export interface Frame {
  width: number;
  height: number;
  /** Channel value 0..255; x from the left, y from the BOTTOM (GL convention). */
  at(x: number, y: number, ch: 0 | 1 | 2): number;
  data: Buffer;
}

/** Render one frame synchronously in the page and read the canvas back (RGBA, bottom-left origin). */
export async function grab(page: Page): Promise<Frame> {
  const r = await page.evaluate(() => window.__ps1!.readPixels());
  const data = Buffer.from(r.base64, 'base64');
  if (data.length !== r.width * r.height * 4) throw new Error('unexpected pixel buffer size');
  return { width: r.width, height: r.height, data, at: (x, y, ch) => data[(y * r.width + x) * 4 + ch] ?? NaN };
}
