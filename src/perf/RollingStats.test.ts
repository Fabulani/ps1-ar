import { describe, expect, it } from 'vitest';
import { RollingStats, percentileNearestRank } from './RollingStats';

describe('percentileNearestRank', () => {
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  it('uses the nearest-rank definition: the value at rank ceil(p/100 * n) of the sorted samples', () => {
    expect(percentileNearestRank(hundred, 50)).toBe(50);
    expect(percentileNearestRank(hundred, 95)).toBe(95);
    expect(percentileNearestRank(hundred, 100)).toBe(100);
    expect(percentileNearestRank([10, 20, 30, 40], 50)).toBe(20); // rank ceil(2) = 2, no interpolation
    expect(percentileNearestRank([10, 20, 30, 40], 95)).toBe(40);
    expect(percentileNearestRank([1, 2, 3, 4, 5], 50)).toBe(3);
  });
  it('p0 is the minimum, a single sample is every percentile, no samples is NaN', () => {
    expect(percentileNearestRank(hundred, 0)).toBe(1);
    expect(percentileNearestRank([7], 95)).toBe(7);
    expect(percentileNearestRank([], 50)).toBeNaN();
  });
});

describe('RollingStats', () => {
  it('is empty at first: count 0 and NaN statistics', () => {
    const s = new RollingStats(10);
    expect(s.count).toBe(0);
    expect(s.p50()).toBeNaN();
    expect(s.p95()).toBeNaN();
    expect(s.mean()).toBeNaN();
  });

  it('computes p50, p95 and mean of what was pushed, in any order', () => {
    const s = new RollingStats(300);
    for (const v of [5, 1, 4, 2, 3]) s.push(v);
    expect(s.count).toBe(5);
    expect(s.p50()).toBe(3);
    expect(s.p95()).toBe(5);
    expect(s.mean()).toBe(3);
  });

  it('keeps only the newest `capacity` samples', () => {
    const s = new RollingStats(3);
    for (let i = 1; i <= 10; i++) s.push(i);
    expect(s.count).toBe(3);
    expect(s.capacity).toBe(3);
    expect(s.mean()).toBe(9); // 8, 9, 10
    expect(s.p50()).toBe(9);
    expect(s.p95()).toBe(10);
  });

  it('does not let a statistics query reorder the window (the ring stays in arrival order)', () => {
    const s = new RollingStats(3);
    for (const v of [3, 1, 2]) s.push(v);
    s.p50();
    s.push(10); // evicts the oldest (3), not the smallest
    expect(s.mean()).toBeCloseTo((1 + 2 + 10) / 3);
  });

  it('ignores non-finite values', () => {
    const s = new RollingStats(5);
    s.push(1);
    s.push(Number.NaN);
    s.push(Infinity);
    expect(s.count).toBe(1);
  });

  it('clear() forgets everything', () => {
    const s = new RollingStats(3);
    s.push(1);
    s.push(2);
    s.clear();
    expect(s.count).toBe(0);
    expect(s.p50()).toBeNaN();
    s.push(4);
    expect(s.mean()).toBe(4);
  });

  it('rejects a capacity below 1', () => {
    expect(() => new RollingStats(0)).toThrow(RangeError);
  });
});
