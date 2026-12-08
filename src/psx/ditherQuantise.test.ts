import { describe, it, expect } from 'vitest';
import { BAYER, ditherThreshold, quantiseChannel, levelsFor, quantiseCell } from './ditherQuantise';
import { DEFAULT_PARTS } from './parts';

describe('BAYER', () => {
  it('matches the reference table row-major', () => {
    expect([...BAYER]).toEqual([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);
  });
  it('is a permutation of 0..15', () => {
    expect([...BAYER].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i));
  });
});

describe('ditherThreshold', () => {
  it('is BAYER/16 - 0.5 + 1/32 indexed by (y%4)*4 + x%4', () => {
    expect(ditherThreshold(0, 0)).toBeCloseTo(-0.5 + 1 / 32);
    expect(ditherThreshold(1, 0)).toBeCloseTo(8 / 16 - 0.5 + 1 / 32);
    expect(ditherThreshold(0, 1)).toBeCloseTo(12 / 16 - 0.5 + 1 / 32);
    expect(ditherThreshold(3, 3)).toBeCloseTo(5 / 16 - 0.5 + 1 / 32);
  });
  it('repeats every 4 cells', () => {
    expect(ditherThreshold(5, 9)).toBe(ditherThreshold(1, 1));
  });
  it('is symmetric around zero (mean 0)', () => {
    let sum = 0;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) sum += ditherThreshold(x, y);
    expect(sum).toBeCloseTo(0);
  });
});

describe('levelsFor', () => {
  it('is 256 when colour reduce is off', () => {
    expect(levelsFor(false, 32)).toBe(256);
  });
  it('is clamped to at least 2 when on', () => {
    expect(levelsFor(true, 1)).toBe(2);
    expect(levelsFor(true, 32)).toBe(32);
  });
});

describe('quantiseChannel (levels 32, no dither)', () => {
  it('maps 0 -> 0 and 1 -> 1', () => {
    expect(quantiseChannel(0, 32, 0)).toBe(0);
    expect(quantiseChannel(1, 32, 0)).toBe(1);
  });
  it('maps 1/255 to the nearest of 0 and 1/31', () => {
    expect(quantiseChannel(1 / 255, 32, 0)).toBe(0);
  });
  it('clamps out-of-range input', () => {
    expect(quantiseChannel(-3, 32, 0)).toBe(0);
    expect(quantiseChannel(7, 32, 0)).toBe(1);
  });
  it('rounds mid grey to the grid', () => {
    expect(quantiseChannel(128 / 255, 32, 0)).toBeCloseTo(16 / 31);
  });
});

describe('quantiseChannel with each Bayer threshold on mid grey', () => {
  const c = 128 / 255; // 15.56 grid steps
  it('lands on level 15 or 16 depending on the threshold, matching the formula', () => {
    const seen = new Set<number>();
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const t = ditherThreshold(x, y);
        const expected = Math.floor(c * 31 + 0.5 + t) / 31;
        expect(quantiseChannel(c, 32, t)).toBe(expected);
        seen.add(Math.round(expected * 31));
      }
    }
    expect([...seen].sort()).toEqual([15, 16]);
  });
  it('lowest threshold rounds down, highest rounds up', () => {
    expect(quantiseChannel(c, 32, ditherThreshold(0, 0)) * 31).toBeCloseTo(15);
    expect(quantiseChannel(c, 32, ditherThreshold(0, 1)) * 31).toBeCloseTo(16);
  });
  it('every output is on the level grid', () => {
    for (let v = 0; v < 256; v++) {
      for (let i = 0; i < 16; i++) {
        const q = quantiseChannel(v / 255, 32, ditherThreshold(i % 4, i >> 2)) * 31;
        expect(Math.abs(q - Math.round(q))).toBeLessThan(1e-9);
      }
    }
  });
});

describe('dither disabled', () => {
  it('is plain rounding to the level grid', () => {
    for (const levels of [2, 4, 32, 64]) {
      for (let v = 0; v < 256; v++) {
        const c = v / 255;
        expect(quantiseCell(c, 0, 0, { levels, dither: false })).toBeCloseTo(Math.round(c * (levels - 1)) / (levels - 1), 9);
      }
    }
  });
  it('levels 256 (colour reduce off) returns the 8-bit input unchanged', () => {
    for (let v = 0; v < 256; v++) expect(quantiseCell(v / 255, 2, 3, { levels: 256, dither: false })).toBeCloseTo(v / 255, 9);
  });
  it('dither with 256 levels moves at most one 8-bit step', () => {
    for (let v = 0; v < 256; v++) {
      const q = quantiseCell(v / 255, 1, 2, { levels: 256, dither: true });
      expect(Math.abs(q - v / 255)).toBeLessThanOrEqual(1 / 255 + 1e-9);
    }
  });
});

describe('quantiseCell', () => {
  it('uses the default look levels via levelsFor', () => {
    const p = DEFAULT_PARTS;
    const levels = levelsFor(p.colorReduce, p.colorLevels);
    expect(quantiseCell(1, 0, 0, { levels, dither: p.dither })).toBe(1);
    expect(quantiseCell(0, 3, 3, { levels, dither: p.dither })).toBe(0);
  });
});
