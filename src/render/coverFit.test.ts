import { describe, it, expect } from 'vitest';
import { coverFit } from './coverFit';

describe('coverFit', () => {
  it('is identity when aspects match', () => {
    expect(coverFit(16 / 9, 16 / 9)).toEqual({ x: 1, y: 1 });
  });
  it('crops the sides of a wide source on a tall screen', () => {
    const s = coverFit(16 / 9, 9 / 16);
    expect(s.y).toBe(1);
    expect(s.x).toBeCloseTo(81 / 256);
  });
  it('crops top and bottom of a tall source on a wide screen', () => {
    const s = coverFit(9 / 16, 16 / 9);
    expect(s.x).toBe(1);
    expect(s.y).toBeCloseTo(81 / 256);
  });
  it('never scales above 1 (the image always covers the screen)', () => {
    for (const [a, b] of [[1, 2], [2, 1], [0.3, 3], [4, 0.2]] as const) {
      const s = coverFit(a, b);
      expect(s.x).toBeLessThanOrEqual(1);
      expect(s.y).toBeLessThanOrEqual(1);
      expect(Math.max(s.x, s.y)).toBe(1);
    }
  });
  it('falls back to identity for degenerate aspects', () => {
    expect(coverFit(0, 1)).toEqual({ x: 1, y: 1 });
    expect(coverFit(1, NaN)).toEqual({ x: 1, y: 1 });
  });
});
