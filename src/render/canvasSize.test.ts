import { describe, it, expect } from 'vitest';
import { computeDrawingSize, MAX_DPR } from './canvasSize';

describe('computeDrawingSize', () => {
  it('uses dpr 1 as-is', () => {
    expect(computeDrawingSize(390, 844, 1)).toEqual({ width: 390, height: 844, dpr: 1 });
  });
  it('clamps dpr to MAX_DPR', () => {
    expect(MAX_DPR).toBe(2);
    expect(computeDrawingSize(390, 844, 3)).toEqual({ width: 780, height: 1688, dpr: 2 });
  });
  it('rounds to whole pixels', () => {
    expect(computeDrawingSize(100.4, 50.5, 1.5)).toEqual({ width: 151, height: 76, dpr: 1.5 });
  });
  it('never returns less than 1px or a non-finite dpr', () => {
    expect(computeDrawingSize(0, 0, 0)).toEqual({ width: 1, height: 1, dpr: 1 });
    expect(computeDrawingSize(10, 10, NaN)).toEqual({ width: 10, height: 10, dpr: 1 });
  });
});
