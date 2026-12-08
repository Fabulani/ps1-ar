import { describe, expect, it } from 'vitest';
import { DEFAULT_BENCH_SECONDS, parsePerfParams } from './params';

describe('parsePerfParams', () => {
  it('defaults: 15 s runs, overlay off', () => {
    expect(parsePerfParams('')).toEqual({ benchSeconds: 15, overlay: false });
    expect(DEFAULT_BENCH_SECONDS).toBe(15);
  });
  it('?benchSeconds= overrides the run length (decimals allowed)', () => {
    expect(parsePerfParams('?benchSeconds=1').benchSeconds).toBe(1);
    expect(parsePerfParams('?source=pattern&benchSeconds=0.5').benchSeconds).toBe(0.5);
    expect(parsePerfParams('benchSeconds=30').benchSeconds).toBe(30);
  });
  it('ignores anything that is not a sensible positive number', () => {
    for (const bad of ['', 'abc', '0', '-3', 'Infinity', 'NaN', '1e9', '0.01']) {
      expect(parsePerfParams(`?benchSeconds=${bad}`).benchSeconds, bad).toBe(15);
    }
  });
  it('?perf=1 starts with the overlay on (1/true/on); anything else leaves it off', () => {
    for (const on of ['1', 'true', 'ON', 'True']) expect(parsePerfParams(`?perf=${on}`).overlay, on).toBe(true);
    for (const off of ['0', 'false', 'off', 'yes', '']) expect(parsePerfParams(`?perf=${off}`).overlay, off).toBe(false);
  });
});
