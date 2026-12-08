import { describe, expect, it } from 'vitest';
import { CANONICAL_FACE } from './canonicalFace';

const { positions, uvs, indices, vertexCount, triangleCount } = CANONICAL_FACE;

describe('canonical face model', () => {
  it('has the documented counts', () => {
    expect(vertexCount).toBe(468);
    expect(triangleCount).toBe(898);
    expect(positions).toBeInstanceOf(Float32Array);
    expect(positions.length).toBe(468 * 3);
    expect(uvs).toBeInstanceOf(Float32Array);
    expect(uvs.length).toBe(468 * 2);
    expect(indices).toBeInstanceOf(Uint16Array);
    expect(indices.length).toBe(898 * 3);
  });

  it('has finite positions in a plausible face-sized box (centimetres)', () => {
    let max = 0;
    for (const v of positions) {
      expect(Number.isFinite(v)).toBe(true);
      max = Math.max(max, Math.abs(v));
    }
    expect(max).toBeGreaterThan(5);
    expect(max).toBeLessThan(20);
  });

  it('all indices are in range', () => {
    for (const i of indices) {
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(468);
    }
  });

  it('every vertex is referenced by at least one triangle', () => {
    const used = new Set<number>(indices);
    expect(used.size).toBe(468);
  });

  it('UVs are in [0, 1]', () => {
    for (const t of uvs) {
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(1);
    }
  });

  it('every triangle is non-degenerate (distinct indices and positive area)', () => {
    for (let t = 0; t < triangleCount; t++) {
      const [a, b, c] = [indices[t * 3]!, indices[t * 3 + 1]!, indices[t * 3 + 2]!];
      expect(new Set([a, b, c]).size).toBe(3);
      const p = (i: number) => [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!] as const;
      const [pa, pb, pc] = [p(a), p(b), p(c)];
      const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]] as const;
      const w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]] as const;
      const cx = u[1] * w[2] - u[2] * w[1];
      const cy = u[2] * w[0] - u[0] * w[2];
      const cz = u[0] * w[1] - u[1] * w[0];
      expect(Math.hypot(cx, cy, cz) / 2).toBeGreaterThan(1e-6);
    }
  });

  it('is edge-manifold: no edge is used by more than two triangles', () => {
    const edges = new Map<number, number>();
    const add = (a: number, b: number) => {
      const key = Math.min(a, b) * 512 + Math.max(a, b);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    };
    for (let t = 0; t < triangleCount; t++) {
      const a = indices[t * 3]!;
      const b = indices[t * 3 + 1]!;
      const c = indices[t * 3 + 2]!;
      add(a, b);
      add(b, c);
      add(c, a);
    }
    for (const n of edges.values()) expect(n).toBeLessThanOrEqual(2);
    // An open surface (face mask): boundary edges exist but interior edges dominate.
    const boundary = [...edges.values()].filter((n) => n === 1).length;
    expect(boundary).toBeGreaterThan(0);
    expect(boundary).toBeLessThan(edges.size / 4);
  });

  it('has the first vertex of the canonical model (nose-tip region sanity)', () => {
    // Vertex 1 is the nose tip in MediaPipe's mesh: on the symmetry plane, most forward (largest z).
    expect(positions[1 * 3]).toBeCloseTo(0, 5);
    let maxZ = -Infinity;
    for (let i = 0; i < 468; i++) maxZ = Math.max(maxZ, positions[i * 3 + 2]!);
    expect(positions[1 * 3 + 2]).toBeGreaterThan(maxZ - 1);
  });
});
