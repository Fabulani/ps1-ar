import { describe, it, expect } from 'vitest';
import { computeDrawingSize } from './canvasSize';
import { applyDrawingSize } from './createRenderer';

/** Mimics three's WebGLRenderer sizing: canvas.width = floor(size * pixelRatio). */
function fakeRenderer() {
  let pixelRatio = 1;
  const calls: unknown[][] = [];
  return {
    calls,
    setPixelRatio(v: number) {
      pixelRatio = v;
      calls.push(['pr', v]);
    },
    setSize(w: number, h: number, updateStyle?: boolean) {
      calls.push(['size', w, h, updateStyle]);
    },
    get buffer() {
      const last = calls.filter((c) => c[0] === 'size').at(-1) as [string, number, number, boolean];
      return { width: Math.floor(last[1] * pixelRatio), height: Math.floor(last[2] * pixelRatio) };
    },
  };
}

describe('applyDrawingSize', () => {
  it('uses pixel ratio 1 and sets the exact drawing size without touching CSS', () => {
    const r = fakeRenderer();
    applyDrawingSize(r, 390, 844, 3);
    expect(r.calls).toEqual([['pr', 1], ['size', 780, 1688, false]]);
  });
  it('makes the drawing buffer exactly computeDrawingSize for fractional DPRs', () => {
    for (const dpr of [1.1, 1.33, 1.8]) {
      for (let w = 200; w < 460; w += 7) {
        for (const h of [333, 640, 811, 844]) {
          const r = fakeRenderer();
          applyDrawingSize(r, w, h, dpr);
          const want = computeDrawingSize(w, h, dpr);
          expect(r.buffer).toEqual({ width: want.width, height: want.height });
        }
      }
    }
  });
});
