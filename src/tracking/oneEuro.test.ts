import { describe, expect, it } from 'vitest';
import { OneEuroFilter, OneEuroFilterArray, SMOOTHING_OFF } from './oneEuro';

const HZ = 30;
const dt = 1 / HZ;

describe('OneEuroFilter', () => {
  it('returns the first sample unchanged', () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 });
    expect(f.filter(0.7, 0)).toBe(0.7);
  });

  it('converges to a constant input', () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 });
    f.filter(0, 0);
    let y = 0;
    for (let i = 1; i <= 300; i++) y = f.filter(1, i * dt);
    expect(y).toBeCloseTo(1, 6);
  });

  it('step response is monotonic, smooth (no overshoot) and lags the input', () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 });
    f.filter(0, 0);
    const ys: number[] = [];
    for (let i = 1; i <= 60; i++) ys.push(f.filter(1, i * dt));
    expect(ys[0]).toBeGreaterThan(0);
    expect(ys[0]).toBeLessThan(0.5); // does not jump
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i]!).toBeGreaterThanOrEqual(ys[i - 1]!);
      expect(ys[i]!).toBeLessThanOrEqual(1);
    }
  });

  it('matches the closed-form low-pass when beta = 0', () => {
    // alpha = 1 / (1 + tau / dt), tau = 1 / (2 pi fc)
    const fc = 2;
    const alpha = 1 / (1 + 1 / (2 * Math.PI * fc) / dt);
    const f = new OneEuroFilter({ minCutoff: fc, beta: 0, dCutoff: 1 });
    f.filter(0, 0);
    expect(f.filter(1, dt)).toBeCloseTo(alpha, 10);
  });

  it('higher beta means less lag on a moving signal', () => {
    const lagAfterRamp = (beta: number): number => {
      const f = new OneEuroFilter({ minCutoff: 1, beta, dCutoff: 1 });
      let y = 0;
      let x = 0;
      for (let i = 0; i < 90; i++) {
        x = i * dt * 0.5; // 0.5 units per second
        y = f.filter(x, i * dt);
      }
      return x - y;
    };
    const lag0 = lagAfterRamp(0);
    const lag10 = lagAfterRamp(10);
    const lag100 = lagAfterRamp(100);
    expect(lag0).toBeGreaterThan(lag10);
    expect(lag10).toBeGreaterThan(lag100);
    expect(lag100).toBeGreaterThanOrEqual(0);
  });

  it('higher beta lets jitter through less than a fast move (still smooths when still)', () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 5, dCutoff: 1 });
    f.filter(0.5, 0);
    let maxDev = 0;
    for (let i = 1; i < 200; i++) {
      const noise = (i % 2 === 0 ? 1 : -1) * 0.002;
      maxDev = Math.max(maxDev, Math.abs(f.filter(0.5 + noise, i * dt) - 0.5));
    }
    expect(maxDev).toBeLessThan(0.002);
  });

  it('ignores non-increasing timestamps (returns the previous output)', () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 });
    f.filter(0, 1);
    const y = f.filter(1, 1.1);
    expect(f.filter(5, 1.1)).toBe(y);
    expect(f.filter(5, 1.0)).toBe(y);
  });

  it('reset forgets history', () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 });
    f.filter(0, 0);
    f.filter(1, dt);
    f.reset();
    expect(f.filter(9, 5)).toBe(9);
  });
});

describe('OneEuroFilterArray', () => {
  it('filters every element independently, in place', () => {
    const p = { minCutoff: 1, beta: 0, dCutoff: 1 };
    const arr = new OneEuroFilterArray(3, p);
    const a = new Float32Array([0, 10, -5]);
    arr.filter(a, 0);
    expect(Array.from(a)).toEqual([0, 10, -5]);
    const b = new Float32Array([1, 10, -5]);
    arr.filter(b, dt);
    expect(b[0]!).toBeGreaterThan(0);
    expect(b[0]!).toBeLessThan(1);
    expect(b[1]).toBe(10);
    expect(b[2]).toBe(-5);
  });

  it('first call after reset passes values through', () => {
    const arr = new OneEuroFilterArray(2, { minCutoff: 1, beta: 0, dCutoff: 1 });
    arr.filter(new Float32Array([0, 0]), 0);
    arr.reset();
    const v = new Float32Array([3, 4]);
    arr.filter(v, 10);
    expect(Array.from(v)).toEqual([3, 4]);
  });

  it('updates parameters at runtime', () => {
    const arr = new OneEuroFilterArray(1, { minCutoff: 1, beta: 0, dCutoff: 1 });
    arr.filter(new Float32Array([0]), 0);
    arr.setParams({ minCutoff: 1000, beta: 0, dCutoff: 1 });
    const v = new Float32Array([1]);
    arr.filter(v, dt);
    expect(v[0]!).toBeGreaterThan(0.99);
  });
});

describe('SMOOTHING_OFF', () => {
  it('lets a 30 Hz landmark through (almost) unchanged, so the filter can be switched off at runtime', () => {
    const arr = new OneEuroFilterArray(1, SMOOTHING_OFF);
    arr.filter(new Float32Array([0]), 0);
    const v = new Float32Array([0.01]);
    arr.filter(v, 1 / 30);
    expect(v[0]!).toBeGreaterThan(0.00999);
  });
});
