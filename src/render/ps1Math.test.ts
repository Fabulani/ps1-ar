import { describe, expect, it } from 'vitest';
import {
  atlasTexel,
  affineUv,
  clampUvToHalfTexel,
  DEFAULT_LIGHT,
  faceNormal,
  flatShade,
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
  it('snaps to a grid of its own size, distinct from the render size', () => {
    // render target 80 x 60, snap grid 40 x 30 (every second low-res pixel): grid = 20 / 15 steps per NDC unit
    const w = 2;
    const snapGrid = { x: 40, y: 30 };
    const ndc = { x: 0.3126, y: -0.2 };
    const out = snapClipXY({ x: ndc.x * w, y: ndc.y * w, w }, snapGrid);
    expect(out.x / w).toBeCloseTo(6 / 20, 12); // 0.3126 * 20 = 6.252 -> 6 (the 80-wide grid would give 13 / 40)
    expect(out.y / w).toBeCloseTo(-3 / 15, 12); // -0.2 * 15 = -3 exactly on a grid line
    const finer = snapClipXY({ x: ndc.x * w, y: ndc.y * w, w }, size);
    expect(finer.x / w).not.toBeCloseTo(out.x / w, 6);
    // every snapped coordinate is a multiple of the coarse step (1 / 20 in x), twice the render pixel (1 / 40)
    for (const v of [-0.91, -0.33, 0.01, 0.49, 0.77]) {
      const s = snapClipXY({ x: v * w, y: 0, w }, snapGrid).x / w;
      expect(Math.abs(s * 20 - Math.round(s * 20))).toBeLessThan(1e-9);
    }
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

describe('gouraudShade (normalised: facing the camera = 1, turned away = darker)', () => {
  const light = [0, 0, 1] as const;
  const tilt = (deg: number, towards: readonly [number, number] = [1, 0]): [number, number, number] => {
    const r = (deg * Math.PI) / 180;
    return [Math.sin(r) * towards[0], Math.sin(r) * towards[1], Math.cos(r)];
  };

  it('is exactly 1 for a surface facing the camera, whatever the floor and the light direction', () => {
    for (const floor of [0, 0.3, 0.55, 0.9]) {
      expect(gouraudShade([0, 0, 1], light, floor)).toBe(1);
      expect(gouraudShade([0, 0, 1], DEFAULT_LIGHT.toLight, floor)).toBe(1);
      expect(gouraudShade([0, 0, 7], DEFAULT_LIGHT.toLight, floor)).toBe(1); // the normal is normalised first
    }
  });
  it('falls from 1 to the floor as the surface turns away: floor + (1 - floor) * cos for a light on the view axis', () => {
    expect(gouraudShade(tilt(60), light, 0.4)).toBeCloseTo(0.4 + 0.6 * 0.5, 12);
    expect(gouraudShade(tilt(30), light, 0.4)).toBeCloseTo(0.4 + 0.6 * Math.cos(Math.PI / 6), 12);
    expect(gouraudShade([0, 1, 0], light, 0.4)).toBeCloseTo(0.4, 12); // edge on: only the floor
    expect(gouraudShade([0, 0, -1], light, 0.4)).toBeCloseTo(0.4, 12); // facing away: no negative light
  });
  it('has a fully lit plateau: with fullLit f, anything at or above f times the frontal Lambert term is exactly 1', () => {
    expect(gouraudShade(tilt(60), light, 0.4, 0.5)).toBe(1); // cos 60 = 0.5 = the plateau edge
    expect(gouraudShade(tilt(45), light, 0.4, 0.5)).toBe(1);
    expect(gouraudShade(tilt(75), light, 0.4, 0.5)).toBeCloseTo(0.4 + 0.6 * (Math.cos((75 * Math.PI) / 180) / 0.5), 12);
    expect(gouraudShade(tilt(90), light, 0.4, 0.5)).toBeCloseTo(0.4, 12);
    expect(gouraudShade(tilt(60), light, 0.4)).toBeCloseTo(0.7, 12); // fullLit defaults to 1: no plateau
  });
  it('never exceeds 1, never goes below the floor, and is monotone in the tilt', () => {
    let previous = 1;
    for (let deg = 0; deg <= 180; deg += 5) {
      const v = gouraudShade(tilt(deg, [-0.6, 0.8]), DEFAULT_LIGHT.toLight, 0.55);
      expect(v).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(0.55 - 1e-12);
      if (deg > 25) expect(v).toBeLessThanOrEqual(previous + 1e-12); // past the light's own tilt, only darker
      previous = v;
    }
  });
});

describe('DEFAULT_LIGHT (headlight: the baked photo already holds the real shadows)', () => {
  const { toLight, ambient, fullLit } = DEFAULT_LIGHT;
  const tiltDown = (deg: number): [number, number, number] => {
    const r = (deg * Math.PI) / 180;
    return [0, -Math.sin(r), Math.cos(r)];
  };

  it('is the view direction itself, (0, 0, 1) in view space, so nothing is lit from above or a side', () => {
    expect(toLight).toEqual([0, 0, 1]);
  });
  it('has a brightness floor of 0.9 and the 0.5 plateau', () => {
    expect(ambient).toBe(0.9);
    expect(fullLit).toBe(0.5);
  });
  it('keeps a face looking straight at the camera at exactly its own brightness', () => {
    expect(gouraudShade([0, 0, 1], toLight, ambient, fullLit)).toBe(1);
    expect(gouraudShade([0, 0, 5], toLight, ambient, fullLit)).toBe(1);
  });
  it('leaves a facet tilted 30 degrees down (under the nose) at no less than 0.92 of its atlas colour', () => {
    expect(gouraudShade(tiltDown(30), toLight, ambient, fullLit)).toBeGreaterThanOrEqual(0.92);
  });
  it('leaves steep downward facets (nostril sides, 70 degrees) at no less than 0.92 too, whichever way they face', () => {
    for (const [x, y] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-0.7, -0.7], [0.6, 0.8]] as const) {
      const r = (70 * Math.PI) / 180;
      const n: [number, number, number] = [Math.sin(r) * x, Math.sin(r) * y, Math.cos(r)];
      expect(gouraudShade(n, toLight, ambient, fullLit), `towards ${x},${y}`).toBeGreaterThanOrEqual(0.92);
    }
  });
  it('is symmetric: a tilt darkens the same whichever way the surface turns', () => {
    const a = gouraudShade(tiltDown(80), toLight, ambient, fullLit);
    const r = (80 * Math.PI) / 180;
    expect(gouraudShade([-Math.sin(r), 0, Math.cos(r)], toLight, ambient, fullLit)).toBeCloseTo(a, 12);
    expect(gouraudShade([0, Math.sin(r), Math.cos(r)], toLight, ambient, fullLit)).toBeCloseTo(a, 12);
  });
  it('still darkens only grazing facets, and never below the floor', () => {
    const grazing = gouraudShade(tiltDown(80), toLight, ambient, fullLit);
    expect(grazing).toBeLessThan(0.95);
    expect(grazing).toBeGreaterThan(ambient);
    expect(gouraudShade([0, 1, 0], toLight, ambient, fullLit)).toBeCloseTo(ambient, 12); // edge on: the floor
    expect(gouraudShade([0, 0, -1], toLight, ambient, fullLit)).toBeCloseTo(ambient, 12);
    expect(ambient).toBeLessThan(1);
    expect(fullLit).toBeGreaterThan(0.3);
    expect(fullLit).toBeLessThanOrEqual(1);
  });
  it('has no separate diffuse term any more', () => {
    expect('diffuse' in DEFAULT_LIGHT).toBe(false);
  });
});

describe('flat shading (one normal per triangle)', () => {
  it('faceNormal is the unit normal of a triangle that is counter-clockwise on screen: it faces the camera (+z)', () => {
    const n = faceNormal([0, 0, -2], [1, 0, -2], [0, 1, -2]);
    expect(n[0]).toBeCloseTo(0, 12);
    expect(n[1]).toBeCloseTo(0, 12);
    expect(n[2]).toBeCloseTo(1, 12);
    const tilted = faceNormal([0, 0, -2], [1, 0, -2.5], [0, 1, -2]); // right edge further away: the surface faces right
    expect(Math.hypot(...tilted)).toBeCloseTo(1, 12);
    expect(tilted[0]).toBeGreaterThan(0);
    expect(tilted[2]).toBeGreaterThan(0);
  });
  it('flatShade equals gouraudShade of the face normal: 1 facing the camera, darker when nearly edge on', () => {
    const light = DEFAULT_LIGHT;
    expect(flatShade([0, 0, -2], [1, 0, -2], [0, 1, -2], light.toLight, light.ambient, light.fullLit)).toBe(1);
    const away: [number, number, number][] = [[0, 0, -2], [1, 0, -2 - 5.5], [0, 1, -2]]; // right edge much further away: faces right at about 80 degrees, nearly edge on
    const n = faceNormal(...(away as [typeof away[0], typeof away[0], typeof away[0]]));
    expect(flatShade(away[0]!, away[1]!, away[2]!, light.toLight, light.ambient, light.fullLit)).toBeCloseTo(
      gouraudShade(n, light.toLight, light.ambient, light.fullLit),
      12,
    );
    expect(flatShade(away[0]!, away[1]!, away[2]!, light.toLight, light.ambient, light.fullLit)).toBeLessThan(0.95);
  });
});
