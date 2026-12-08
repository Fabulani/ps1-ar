import { describe, it, expect } from 'vitest';
import * as parts from './parts';
import {
  DEFAULT_PARTS, pixelFactor, lowResSize, effectiveFactor, togglePart, snapGridSize, SNAP_ROWS_MIN, SNAP_ROWS_MAX,
  type PsxParts,
} from './parts';

/** Every part off: full-resolution, bilinear, no dither, no colour reduction, no snap, perspective-correct. */
const ALL_OFF: PsxParts = {
  pixelate: false, rows: 240, nearest: false, dither: false,
  colorReduce: false, colorLevels: 256, vertexSnap: false, snapRows: 120, affine: 0,
};

describe('DEFAULT_PARTS (the single look: Retro+)', () => {
  it('is 240 rows, nearest, dither, 32 colour levels, vertex snap on a 120-row grid and affine mapping', () => {
    expect(DEFAULT_PARTS).toEqual({
      pixelate: true, rows: 240, nearest: true, dither: true,
      colorReduce: true, colorLevels: 32, vertexSnap: true, snapRows: 120, affine: 1,
    });
  });
  it('snaps vertices to a grid coarser than the render pixels, so the snap is visible', () => {
    expect(DEFAULT_PARTS.snapRows).toBeLessThan(DEFAULT_PARTS.rows);
    expect(SNAP_ROWS_MIN).toBe(30);
    expect(SNAP_ROWS_MAX).toBe(240);
  });
  it('has no presets any more', () => {
    for (const name of ['PRESETS', 'PRESET_NAMES', 'DEFAULT_PRESET']) expect(name in parts, name).toBe(false);
  });
});

describe('pixelFactor', () => {
  it('rounds screenH / rows', () => {
    expect(pixelFactor(720, 240)).toBe(3);
    expect(pixelFactor(1688, 240)).toBe(7);
    expect(pixelFactor(1000, 448)).toBe(2);
  });
  it('clamps to 1..10', () => {
    expect(pixelFactor(100, 450)).toBe(1);
    expect(pixelFactor(4000, 100)).toBe(10);
  });
  it('is safe for degenerate input', () => {
    expect(pixelFactor(0, 240)).toBe(1);
    expect(pixelFactor(720, 0)).toBe(1);
    expect(pixelFactor(NaN, 240)).toBe(1);
  });
});

describe('lowResSize', () => {
  it('is ceil(screen / factor)', () => {
    expect(lowResSize(1280, 720, 3)).toEqual({ width: 427, height: 240 });
    expect(lowResSize(1688, 780, 7)).toEqual({ width: 242, height: 112 });
    expect(lowResSize(100, 100, 1)).toEqual({ width: 100, height: 100 });
  });
  it('never returns less than 1', () => {
    expect(lowResSize(0, 0, 3)).toEqual({ width: 1, height: 1 });
  });
});

describe('effectiveFactor', () => {
  it('is 1 when pixelate is off', () => {
    expect(effectiveFactor(ALL_OFF, 720)).toBe(1);
  });
  it('uses pixelFactor when pixelate is on', () => {
    expect(effectiveFactor(DEFAULT_PARTS, 720)).toBe(3);
  });
});

describe('togglePart', () => {
  const base: PsxParts = ALL_OFF;
  it('flips booleans immutably', () => {
    const next = togglePart(base, 'pixelate');
    expect(next.pixelate).toBe(true);
    expect(base.pixelate).toBe(false);
    expect(togglePart(next, 'pixelate').pixelate).toBe(false);
  });
  it('flips affine between 0 and 1', () => {
    expect(togglePart(base, 'affine').affine).toBe(1);
    expect(togglePart({ ...base, affine: 0.4 }, 'affine').affine).toBe(0);
  });
});

describe('snapGridSize (the vertex-snap grid, separate from the render size)', () => {
  it('has snapRows rows, and the columns follow the low-res aspect', () => {
    expect(snapGridSize(427, 240, 120)).toEqual({ width: 214, height: 120 }); // ceil(427 * 120 / 240)
    expect(snapGridSize(320, 240, 60)).toEqual({ width: 80, height: 60 });
    expect(snapGridSize(240, 427, 120)).toEqual({ width: 68, height: 120 }); // portrait phone
  });
  it('equals the low-res size when snapRows is the low-res height (240 rows: the former behaviour)', () => {
    expect(snapGridSize(427, 240, 240)).toEqual({ width: 427, height: 240 });
    expect(snapGridSize(242, 112, 112)).toEqual({ width: 242, height: 112 });
  });
  it('is safe for degenerate input (never below 1)', () => {
    expect(snapGridSize(0, 0, 120)).toEqual({ width: 1, height: 120 });
    expect(snapGridSize(100, 100, 0)).toEqual({ width: 1, height: 1 });
    expect(snapGridSize(NaN, 240, 120).width).toBe(1);
  });
});
