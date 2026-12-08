import { describe, expect, it } from 'vitest';
import { CANONICAL_FACE } from './canonicalFace';
import { FACE_OVAL } from './landmarkGroups';
import { PLANAR_UV_MARGIN, planarUv, planarUvBounds } from './planarUv';

const oval = FACE_OVAL.map((l) => [CANONICAL_FACE.positions[l * 3]!, CANONICAL_FACE.positions[l * 3 + 1]!] as const);

describe('planarUv (front unwrap of the canonical face)', () => {
  it('puts every face-oval point inside [0, 1] with the margin, touching it on the tighter axis', () => {
    const us = oval.map(([x, y]) => planarUv(x, y)[0]);
    const vs = oval.map(([x, y]) => planarUv(x, y)[1]);
    expect(Math.min(...us, ...vs)).toBeGreaterThanOrEqual(PLANAR_UV_MARGIN - 1e-9);
    expect(Math.max(...us, ...vs)).toBeLessThanOrEqual(1 - PLANAR_UV_MARGIN + 1e-9);
    // the face is taller than wide: v spans the whole margin-to-margin range, u is centred in what is left
    expect(Math.min(...vs)).toBeCloseTo(PLANAR_UV_MARGIN, 9);
    expect(Math.max(...vs)).toBeCloseTo(1 - PLANAR_UV_MARGIN, 9);
    expect((Math.min(...us) + Math.max(...us)) / 2).toBeCloseTo(0.5, 9);
  });
  it('preserves the aspect ratio: u and v scale equally, u grows with x and v with y (upright, not mirrored)', () => {
    const [u0, v0] = planarUv(0, 0);
    const [u1, v1] = planarUv(2, 3);
    expect((u1 - u0) / 2).toBeCloseTo((v1 - v0) / 3, 12);
    expect(u1).toBeGreaterThan(u0);
    expect(v1).toBeGreaterThan(v0);
  });
  it('reports the covered UV rectangle', () => {
    const b = planarUvBounds();
    expect(b.maxV - b.minV).toBeCloseTo(1 - 2 * PLANAR_UV_MARGIN, 9);
    expect(b.maxU - b.minU).toBeLessThan(b.maxV - b.minV);
  });
  it('uses a small margin (room for the atlas overscan)', () => {
    expect(PLANAR_UV_MARGIN).toBeGreaterThanOrEqual(0.02);
    expect(PLANAR_UV_MARGIN).toBeLessThanOrEqual(0.05);
  });
});
