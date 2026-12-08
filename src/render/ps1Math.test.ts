import { describe, expect, it } from 'vitest';
import {
  atlasTexel,
  affineUv,
  clampUvToHalfTexel,
  DEFAULT_LIGHT,
  gouraudShade,
  mixUv,
  perspectiveUv,
  SNAP_MIN_W,
  snapClipXY,
  snapNdc,
  type Bary,
  type Uv3,
} from './ps1Math';

describe('snapNdc (vertex snap on the low-res pixel grid)', () => {
  it('snaps to the grid of size/2 steps per NDC unit (every low-res pixel boundary)', () => {
    // size 80: grid = 40 steps per NDC unit, so snapped * 40 is an integer
    for (const v of [-0.99, -0.5, -0.013, 0, 0.0124, 0.3333, 0.77, 1]) {
      const s = snapNdc(v, 80);
      expect(Number.isInteger(Math.round(s * 40 * 1e6) / 1e6)).toBe(true);
      expect(Math.abs(s - v)).toBeLessThanOrEqual(1 / 80 + 1e-12); // at most half a low-res pixel (1/size NDC)
    }
  });
  it('matches round(ndc * size * 0.5) / (size * 0.5) with ties rounding up', () => {
    expect(snapNdc(0.3, 80)).toBeCloseTo(12 / 40, 12);
    expect(snapNdc(0.3124, 80)).toBeCloseTo(12 / 40, 12); // 12.496 -> 12
    expect(snapNdc(0.3126, 80)).toBeCloseTo(13 / 40, 12); // 12.504 -> 13
    expect(snapNdc(0.0125, 80)).toBeCloseTo(1 / 40, 12); // exactly 0.5 -> up
    expect(snapNdc(-0.0125, 80)).toBeCloseTo(0, 12); // -0.5 -> 0 (round half toward +inf, like Math.round)
    expect(snapNdc(-0.0375, 80)).toBeCloseTo(-1 / 40, 12); // -1.5 -> -1
  });
  it('is idempotent and keeps the grid points fixed', () => {
    for (const v of [-0.7, 0.123, 0.5, 0.999]) {
      const once = snapNdc(v, 60);
      expect(snapNdc(once, 60)).toBeCloseTo(once, 12);
    }
    expect(snapNdc(0, 60)).toBe(0);
  });
  it('works for odd sizes (grid points then lie on pixel centres)', () => {
    // size 83 => 41.5 steps per NDC unit
    const s = snapNdc(0.1, 83);
    expect(s * 41.5).toBeCloseTo(Math.round(0.1 * 41.5), 10);
  });
  it('handles the extremes', () => {
    expect(snapNdc(1, 80)).toBe(1); // 40 is a grid point
    expect(snapNdc(-1, 80)).toBe(-1);
    expect(snapNdc(1.0001, 80)).toBe(1); // outside by less than half a step snaps back onto the edge
  });
});

describe('snapClipXY', () => {
  const size = { x: 80, y: 60 };
  it('snaps NDC (clip.xy / w) and scales back by w', () => {
    const w = 3;
    const ndc = { x: 0.3126, y: -0.2 };
    const out = snapClipXY({ x: ndc.x * w, y: ndc.y * w, w }, size);
    expect(out.x / w).toBeCloseTo(13 / 40, 12);
    expect(out.y / w).toBeCloseTo(-6 / 30, 12); // -0.2 * 30 = -6 exactly a grid line
  });
  it('leaves vertices at or behind w = 1e-4 untouched (no divide blow-up)', () => {
    expect(SNAP_MIN_W).toBe(1e-4);
    for (const w of [1e-4, 5e-5, 0, -1]) {
      expect(snapClipXY({ x: 0.123, y: -0.456, w }, size)).toEqual({ x: 0.123, y: -0.456 });
    }
    const near = snapClipXY({ x: 0.0127 * 2e-4, y: 0, w: 2e-4 }, size);
    expect(near.x / 2e-4).toBeCloseTo(1 / 40, 9); // just above the guard it does snap (0.0127 * 40 = 0.508 -> 1)
  });
});

const tri: Uv3 = [[0, 0], [1, 0], [0, 1]];

describe('affine vs perspective UV', () => {
  it('both reproduce the corner UVs at the vertices', () => {
    const ws: [number, number, number] = [1, 3, 7];
    const corners: Bary[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    corners.forEach((b, i) => {
      expect(affineUv(b, tri)).toEqual(tri[i]);
      const p = perspectiveUv(b, tri, ws);
      expect(p[0]).toBeCloseTo(tri[i]![0]);
      expect(p[1]).toBeCloseTo(tri[i]![1]);
    });
  });
  it('are identical when all w are equal (no perspective)', () => {
    const b: Bary = [0.2, 0.3, 0.5];
    const a = affineUv(b, tri);
    const p = perspectiveUv(b, tri, [4, 4, 4]);
    expect(p[0]).toBeCloseTo(a[0], 12);
    expect(p[1]).toBeCloseTo(a[1], 12);
  });
  it('differ strongly for unequal w: affine is linear in screen space, perspective is biased towards near vertices', () => {
    const b: Bary = [1 / 3, 1 / 3, 1 / 3];
    const ws: [number, number, number] = [1, 4, 4];
    expect(affineUv(b, tri)[0]).toBeCloseTo(1 / 3, 12);
    const p = perspectiveUv(b, tri, ws);
    // vertex 0 (u=0, v=0) is the near one (small w) and dominates: both u and v shrink
    expect(p[0]).toBeLessThan(0.2);
    expect(p[1]).toBeLessThan(0.2);
  });
  it('affine equals the perspective-correct interpolation of vec3(uv * w, w) divided out (the vAff trick)', () => {
    const ws: [number, number, number] = [1, 2.5, 6];
    const b: Bary = [0.15, 0.55, 0.3];
    // What the GPU does for a varying: sum(b_i / w_i * a_i) / sum(b_i / w_i)
    const denom = b[0] / ws[0] + b[1] / ws[1] + b[2] / ws[2];
    const interp = (get: (i: 0 | 1 | 2) => number) =>
      (b[0] * get(0) / ws[0] + b[1] * get(1) / ws[1] + b[2] * get(2) / ws[2]) / denom;
    const vx = interp((i) => tri[i]![0] * ws[i]);
    const vy = interp((i) => tri[i]![1] * ws[i]);
    const vz = interp((i) => ws[i]);
    const a = affineUv(b, tri);
    expect(vx / vz).toBeCloseTo(a[0], 12);
    expect(vy / vz).toBeCloseTo(a[1], 12);
  });
  it('mixUv fades between perspective (0) and affine (1)', () => {
    expect(mixUv([0.2, 0.4], [0.6, 0.8], 0)).toEqual([0.2, 0.4]);
    expect(mixUv([0.2, 0.4], [0.6, 0.8], 1)).toEqual([0.6, 0.8]);
    const m = mixUv([0.2, 0.4], [0.6, 0.8], 0.25);
    expect(m[0]).toBeCloseTo(0.3);
    expect(m[1]).toBeCloseTo(0.5);
  });
});

describe('atlas sampling helpers', () => {
  it('clamps UVs to half a texel inside [0, 1]', () => {
    const c = clampUvToHalfTexel([-0.2, 1.4], 128);
    expect(c[0]).toBeCloseTo(0.5 / 128, 12);
    expect(c[1]).toBeCloseTo(1 - 0.5 / 128, 12);
    expect(clampUvToHalfTexel([0.3, 0.6], 128)).toEqual([0.3, 0.6]);
  });
  it('picks the nearest texel: floor(uv * size), with the ends clamped', () => {
    expect(atlasTexel([0, 0], 8)).toEqual([0, 0]);
    expect(atlasTexel([1, 1], 8)).toEqual([7, 7]);
    expect(atlasTexel([0.49, 0.51], 8)).toEqual([3, 4]);
    expect(atlasTexel([0.13, 0.99], 8)).toEqual([1, 7]);
    expect(atlasTexel([-5, 5], 8)).toEqual([0, 7]);
  });
});

describe('gouraudShade', () => {
  const light = [0, 0, 1] as const;
  it('is ambient + diffuse * max(n.l, 0)', () => {
    expect(gouraudShade([0, 0, 1], light, 0.4, 0.6)).toBeCloseTo(1);
    expect(gouraudShade([0, 1, 0], light, 0.4, 0.6)).toBeCloseTo(0.4); // grazing: only ambient
    expect(gouraudShade([0, 0, -1], light, 0.4, 0.6)).toBeCloseTo(0.4); // facing away: no negative light
    expect(gouraudShade([0, 0.6, 0.8], light, 0.4, 0.6)).toBeCloseTo(0.4 + 0.6 * 0.8);
  });
  it('normalises the normal', () => {
    expect(gouraudShade([0, 0, 5], light, 0.4, 0.6)).toBeCloseTo(1);
  });
});

describe('DEFAULT_LIGHT', () => {
  it('is a unit direction from the camera\'s upper left, towards the viewer', () => {
    const [x, y, z] = DEFAULT_LIGHT.toLight;
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
    expect(x).toBeLessThan(0); // left
    expect(y).toBeGreaterThan(0); // up
    expect(z).toBeGreaterThan(0); // towards the camera
  });
  it('leaves a face looking straight at the camera at about its own brightness', () => {
    const s = gouraudShade([0, 0, 1], DEFAULT_LIGHT.toLight, DEFAULT_LIGHT.ambient, DEFAULT_LIGHT.diffuse);
    expect(s).toBeGreaterThan(0.95);
    expect(s).toBeLessThan(1.05);
  });
  it('darkens surfaces turned away from the light but never to black', () => {
    const away = gouraudShade([0.8, -0.5, 0.33], DEFAULT_LIGHT.toLight, DEFAULT_LIGHT.ambient, DEFAULT_LIGHT.diffuse);
    expect(away).toBeCloseTo(DEFAULT_LIGHT.ambient, 12);
    expect(DEFAULT_LIGHT.ambient).toBeGreaterThan(0.3);
  });
});
