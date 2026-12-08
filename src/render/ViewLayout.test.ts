import { describe, it, expect } from 'vitest';
import { computeInset, planView, swapView, viewFromParam, INSET_BORDER, INSET_FRACTION, INSET_MARGIN } from './ViewLayout';

describe('computeInset (landscape 320x240 css, factor 4, low-res 80x60)', () => {
  const L = computeInset({ w: 80, h: 60 }, { w: 320, h: 240 });
  it('is a square of round(0.35 * min) low-res pixels, top right, 2 px from the edges', () => {
    expect(INSET_FRACTION).toBe(0.35);
    expect(INSET_MARGIN).toBe(2);
    expect(L.low.w).toBe(21); // round(0.35 * 60)
    expect(L.low.h).toBe(21);
    expect(L.low.x + L.low.w).toBe(80 - 2);
    // GL origin is the bottom left: the top edge sits 2 px below the top of the target
    expect(L.low.y + L.low.h).toBe(60 - 2);
    expect(L.low).toEqual({ x: 57, y: 37, w: 21, h: 21 });
  });
  it('has the same rect in css pixels with a top-left origin', () => {
    expect(L.css).toEqual({ x: 228, y: 8, w: 84, h: 84 });
  });
  it('keeps a 1 px border inside the rect', () => {
    expect(INSET_BORDER).toBe(1);
    expect(L.content).toEqual({ x: 58, y: 38, w: 19, h: 19 });
  });
  it('hitTest: inside yes, outside no, left/top edges in, right/bottom edges out', () => {
    expect(L.hitTest(270, 50)).toBe(true);
    expect(L.hitTest(228, 8)).toBe(true);
    expect(L.hitTest(227.9, 50)).toBe(false);
    expect(L.hitTest(270, 7.9)).toBe(false);
    expect(L.hitTest(311.9, 91.9)).toBe(true);
    expect(L.hitTest(312, 50)).toBe(false);
    expect(L.hitTest(270, 92)).toBe(false);
    expect(L.hitTest(10, 10)).toBe(false); // top left corner of the canvas
    expect(L.hitTest(10, 230)).toBe(false); // bottom left
    expect(L.hitTest(310, 230)).toBe(false); // bottom right: not the inset (a css y that would be wrong if the origin were flipped)
  });
});

describe('computeInset (portrait 240x320 css, factor 5, low-res 48x64)', () => {
  const L = computeInset({ w: 48, h: 64 }, { w: 240, h: 320 });
  it('sizes from the shorter side', () => {
    expect(L.low).toEqual({ x: 29, y: 45, w: 17, h: 17 }); // round(0.35 * 48) = 17
  });
  it('maps to css top right', () => {
    expect(L.css).toEqual({ x: 145, y: 10, w: 85, h: 85 });
    expect(L.hitTest(190, 50)).toBe(true);
    expect(L.hitTest(190, 150)).toBe(false);
    expect(L.hitTest(30, 50)).toBe(false);
  });
});

describe('computeInset when the low-res target overhangs the canvas (331x247 css, factor 4, low-res 83x62)', () => {
  it('uses the real css size of a cell, anchored at the canvas bottom-left like the screen pass', () => {
    const L = computeInset({ w: 83, h: 62 }, { w: 331, h: 247 }, { w: 4, h: 4 });
    expect(L.low).toEqual({ x: 59, y: 38, w: 22, h: 22 });
    expect(L.css).toEqual({ x: 236, y: 7, w: 88, h: 88 }); // 247 - (38 + 22) * 4
  });
});

describe('computeInset degenerate sizes', () => {
  it('never produces a rect outside the target or a content area below 1 px', () => {
    for (const [w, h] of [[1, 1], [3, 3], [10, 4], [4, 10]] as const) {
      const L = computeInset({ w, h }, { w: w * 4, h: h * 4 });
      expect(L.low.x).toBeGreaterThanOrEqual(0);
      expect(L.low.y).toBeGreaterThanOrEqual(0);
      expect(L.low.x + L.low.w).toBeLessThanOrEqual(w);
      expect(L.low.y + L.low.h).toBeLessThanOrEqual(h);
      expect(L.content.w).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('planView', () => {
  const low = { w: 80, h: 60 };
  it("'full' is the whole target without a scissor, aspect of the target", () => {
    expect(planView('full', 'rect', low)).toEqual({ viewport: { x: 0, y: 0, w: 80, h: 60 }, scissor: null, aspect: 80 / 60 });
    expect(planView('full', 'cover', low)).toEqual({ viewport: { x: 0, y: 0, w: 80, h: 60 }, scissor: null, aspect: 80 / 60 });
  });
  it("a rect with 'rect' fit: viewport = scissor = rect, aspect of the rect", () => {
    const r = { x: 58, y: 38, w: 19, h: 19 };
    expect(planView(r, 'rect', low)).toEqual({ viewport: r, scissor: r, aspect: 1 });
  });
  it("a rect with 'cover' fit: a target-sized viewport that covers the rect, centred on it, scissored to it", () => {
    const r = { x: 58, y: 38, w: 20, h: 20 };
    const p = planView(r, 'cover', low);
    expect(p.scissor).toEqual(r);
    expect(p.aspect).toBeCloseTo(80 / 60, 12); // the camera keeps the aspect of the whole target
    expect(p.viewport.h).toBe(20); // k = max(20/80, 20/60) = 1/3: 27 x 20 would not cover, so 80/3 -> 27 wide, 20 tall
    expect(p.viewport.w).toBe(27);
    expect(p.viewport.x).toBe(Math.round(58 + 10 - 13.5));
    expect(p.viewport.y).toBe(38);
    expect(p.viewport.w).toBeGreaterThanOrEqual(r.w + 0); // covers the rect horizontally...
  });
  it("'cover' always covers the rect, in portrait too", () => {
    const portrait = { w: 48, h: 64 };
    const r = { x: 29, y: 45, w: 17, h: 17 };
    const p = planView(r, 'cover', portrait);
    expect(p.viewport.w).toBeGreaterThanOrEqual(r.w);
    expect(p.viewport.h).toBeGreaterThanOrEqual(r.h);
    expect(p.viewport.x).toBeLessThanOrEqual(r.x);
    expect(p.viewport.y).toBeLessThanOrEqual(r.y);
    expect(p.viewport.x + p.viewport.w).toBeGreaterThanOrEqual(r.x + r.w);
    expect(p.viewport.y + p.viewport.h).toBeGreaterThanOrEqual(r.y + r.h);
  });
});

describe('view state helpers', () => {
  it('swapView flips camera and model', () => {
    expect(swapView('camera')).toBe('model');
    expect(swapView('model')).toBe('camera');
  });
  it('viewFromParam reads camera and model, case-insensitively, else null', () => {
    expect(viewFromParam('model')).toBe('model');
    expect(viewFromParam('CAMERA')).toBe('camera');
    expect(viewFromParam('x')).toBeNull();
    expect(viewFromParam(null)).toBeNull();
  });
});
