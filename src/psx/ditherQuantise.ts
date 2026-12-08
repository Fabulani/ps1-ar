/**
 * TypeScript reference implementation of the screen-pass maths (Bayer dither + quantise).
 * The GLSL in render/shaders/screen.frag.glsl must stay equivalent; unit tests and the
 * Playwright shader pixel test use this module as ground truth.
 *
 * Look conventions follow the author's psx-filter Godot add-on.
 */

/** 4x4 Bayer matrix, row-major, index = (cell.y % 4) * 4 + cell.x % 4. */
export const BAYER: readonly number[] = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Levels per channel actually used: 256 when colour reduce is off, else at least 2. */
export function levelsFor(colorReduce: boolean, colorLevels: number): number {
  return colorReduce ? Math.max(colorLevels, 2) : 256;
}

/** Dither threshold for a low-res cell, in (-0.5, 0.5): BAYER/16 - 0.5 + 1/32. */
export function ditherThreshold(cellX: number, cellY: number): number {
  const b = BAYER[(((cellY % 4) + 4) % 4) * 4 + (((cellX % 4) + 4) % 4)] ?? 0;
  return b / 16 - 0.5 + 1 / 32;
}

/** Quantise one channel in [0,1] to `levels` levels, shifted by threshold `t`. */
export function quantiseChannel(c: number, levels: number, t: number): number {
  const steps = levels - 1;
  const clamped = Math.min(1, Math.max(0, c));
  return Math.floor(clamped * steps + 0.5 + t) / steps;
}

export interface QuantiseOptions {
  levels: number;
  dither: boolean;
}

/** Full per-cell operation for one channel: threshold (if dithering) then quantise. */
export function quantiseCell(c: number, cellX: number, cellY: number, opts: QuantiseOptions): number {
  const t = opts.dither ? ditherThreshold(cellX, cellY) : 0;
  return quantiseChannel(c, opts.levels, t);
}
