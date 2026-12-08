import { describe, it, expect } from 'vitest';
import { PRESETS, PRESET_NAMES, pixelFactor, lowResSize, effectiveFactor, togglePart, type PsxParts } from './parts';

describe('presets', () => {
  it('DEFAULT matches the reference table', () => {
    expect(PRESETS.DEFAULT).toEqual({
      pixelate: true, rows: 450, nearest: true, dither: true,
      colorReduce: true, colorLevels: 64, vertexSnap: false, affine: 0,
    });
  });
  it('RETRO matches the reference table', () => {
    expect(PRESETS.RETRO).toMatchObject({
      pixelate: true, rows: 448, nearest: false, dither: false, colorReduce: false, vertexSnap: false, affine: 0,
    });
  });
  it('RETRO_PLUS matches the reference table', () => {
    expect(PRESETS.RETRO_PLUS).toEqual({
      pixelate: true, rows: 240, nearest: true, dither: true,
      colorReduce: true, colorLevels: 32, vertexSnap: true, affine: 1,
    });
  });
  it('OFF has every part off', () => {
    expect(PRESETS.OFF).toMatchObject({
      pixelate: false, nearest: false, dither: false, colorReduce: false, vertexSnap: false, affine: 0,
    });
  });
  it('lists presets in keyboard order 1-4', () => {
    expect(PRESET_NAMES).toEqual(['DEFAULT', 'RETRO', 'RETRO_PLUS', 'OFF']);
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
    expect(effectiveFactor(PRESETS.OFF, 720)).toBe(1);
  });
  it('uses pixelFactor when pixelate is on', () => {
    expect(effectiveFactor(PRESETS.RETRO_PLUS, 720)).toBe(3);
  });
});

describe('togglePart', () => {
  const base: PsxParts = PRESETS.OFF;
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
