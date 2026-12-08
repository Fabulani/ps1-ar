import { describe, expect, it } from 'vitest';
import { FACE_DETAILS, PS1_FACES } from './ps1Face';
import {
  ATLAS_OVERSCAN,
  atlasBakeVertices,
  DEFAULT_POSTERISE_LEVELS,
  POSTERISE_MAX,
  POSTERISE_MIN,
  posteriseByte,
  posteriseLevels,
  uvToClip,
  videoTexCoords,
} from './atlasMath';

describe('uvToClip', () => {
  it('maps the unit UV square onto clip space: gl_Position = uv * 2 - 1', () => {
    expect(uvToClip(0, 0)).toEqual([-1, -1]);
    expect(uvToClip(1, 1)).toEqual([1, 1]);
    expect(uvToClip(0.5, 0.5)).toEqual([0, 0]);
    expect(uvToClip(0.25, 0.75)).toEqual([-0.5, 0.5]);
  });
  it('puts a UV at texel (i, j) of an N x N atlas at the matching pixel centre of the target', () => {
    const n = 128;
    for (const [i, j] of [[0, 0], [5, 100], [127, 127]] as const) {
      const [x, y] = uvToClip((i + 0.5) / n, (j + 0.5) / n);
      // clip -> pixel coordinates of an n x n viewport: (x * 0.5 + 0.5) * n
      expect((x * 0.5 + 0.5) * n).toBeCloseTo(i + 0.5, 9);
      expect((y * 0.5 + 0.5) * n).toBeCloseTo(j + 0.5, 9);
    }
  });
});

for (const detail of FACE_DETAILS) describe(`videoTexCoords, topology "${detail}"`, () => {
  const PS1_FACE = PS1_FACES[detail];
  it('turns landmark x, y (y down) into texture coordinates (v up) of the unmirrored video, per chosen vertex', () => {
    const lm = new Float32Array(478 * 3);
    for (let i = 0; i < 468; i++) {
      lm[i * 3] = i / 1000;
      lm[i * 3 + 1] = 0.25 + i / 2000;
    }
    const out = new Float32Array(PS1_FACE.vertexCount * 2);
    videoTexCoords(PS1_FACE, lm, out);
    for (let v = 0; v < PS1_FACE.vertexCount; v++) {
      const l = PS1_FACE.landmarkIndices[v]!;
      expect(out[v * 2]).toBeCloseTo(l / 1000, 6);
      expect(out[v * 2 + 1]).toBeCloseTo(1 - (0.25 + l / 2000), 6);
    }
  });
});

for (const detail of FACE_DETAILS) describe(`atlasBakeVertices (overscan against rasterisation gaps), topology "${detail}"`, () => {
  const PS1_FACE = PS1_FACES[detail];
  const n = PS1_FACE.vertexCount;
  const video = new Float32Array(n * 2);
  // A rotated, scaled, shifted copy of the UVs plays the video coordinates: video = A * uv + b.
  const A = [[0.3, 0.1], [-0.1, 0.3]] as const;
  const b = [0.45, 0.4] as const;
  for (let i = 0; i < n; i++) {
    const u = PS1_FACE.uvs[i * 2]!;
    const v = PS1_FACE.uvs[i * 2 + 1]!;
    video[i * 2] = A[0][0] * u + A[0][1] * v + b[0];
    video[i * 2 + 1] = A[1][0] * u + A[1][1] * v + b[1];
  }

  it('with overscan 1 is exactly the plain mapping', () => {
    const out = atlasBakeVertices(PS1_FACE.uvs, video, 1);
    for (let i = 0; i < n; i++) {
      expect(out.clip[i * 2]).toBeCloseTo(PS1_FACE.uvs[i * 2]! * 2 - 1, 6);
      expect(out.clip[i * 2 + 1]).toBeCloseTo(PS1_FACE.uvs[i * 2 + 1]! * 2 - 1, 6);
      expect(out.video[i * 2]).toBeCloseTo(video[i * 2]!, 6);
      expect(out.video[i * 2 + 1]).toBeCloseTo(video[i * 2 + 1]!, 6);
    }
  });

  it('grows the mesh about its centre and keeps the UV-to-video mapping consistent (an affine map is preserved)', () => {
    const out = atlasBakeVertices(PS1_FACE.uvs, video, ATLAS_OVERSCAN);
    expect(ATLAS_OVERSCAN).toBeGreaterThan(1);
    expect(ATLAS_OVERSCAN).toBeLessThan(1.1);
    for (let i = 0; i < n; i++) {
      const u = (out.clip[i * 2]! + 1) / 2;
      const v = (out.clip[i * 2 + 1]! + 1) / 2;
      expect(out.video[i * 2]).toBeCloseTo(A[0][0] * u + A[0][1] * v + b[0], 5);
      expect(out.video[i * 2 + 1]).toBeCloseTo(A[1][0] * u + A[1][1] * v + b[1], 5);
    }
    // grown: at least one vertex moved outwards by about (k - 1) * its distance from the centre
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      cx += PS1_FACE.uvs[i * 2]! / n;
      cy += PS1_FACE.uvs[i * 2 + 1]! / n;
    }
    let far = 0;
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const d0 = Math.hypot(PS1_FACE.uvs[i * 2]! - cx, PS1_FACE.uvs[i * 2 + 1]! - cy);
      const d1 = Math.hypot((out.clip[i * 2]! + 1) / 2 - cx, (out.clip[i * 2 + 1]! + 1) / 2 - cy);
      if (d0 > far) {
        far = d0;
        moved = d1 / d0;
      }
    }
    expect(moved).toBeCloseTo(ATLAS_OVERSCAN, 5);
  });
});

describe('posterise (atlas colours quantised to N levels per channel during the bake)', () => {
  it('has the documented range and default (16 levels, slider 4..32)', () => {
    expect([POSTERISE_MIN, POSTERISE_MAX, DEFAULT_POSTERISE_LEVELS]).toEqual([4, 32, 16]);
  });
  it('uses 256 levels (every byte unchanged) when off, else the level count clamped to a whole number in 2..256', () => {
    expect(posteriseLevels(false, 16)).toBe(256);
    expect(posteriseLevels(true, 16)).toBe(16);
    expect(posteriseLevels(true, 7.6)).toBe(8);
    expect(posteriseLevels(true, 1)).toBe(2);
    expect(posteriseLevels(true, 1000)).toBe(256);
    expect(posteriseLevels(true, NaN)).toBe(DEFAULT_POSTERISE_LEVELS);
  });
  it('maps every byte onto the N-level grid round(k / (N - 1) * 255), to the nearest level', () => {
    for (const n of [4, 16, 32]) {
      const grid = Array.from({ length: n }, (_, k) => Math.round((k / (n - 1)) * 255));
      const seen = new Set<number>();
      for (let v = 0; v < 256; v++) {
        const q = posteriseByte(v, n);
        seen.add(q);
        expect(grid, `${v} at ${n} levels -> ${q}`).toContain(q);
        const nearest = Math.min(...grid.map((g) => Math.abs(g - v)));
        expect(Math.abs(q - v), `${v} at ${n} levels`).toBeLessThanOrEqual(nearest + 1);
      }
      expect(seen.size).toBe(n); // every level is reached
    }
  });
  it('is the identity at 256 levels and keeps black and white', () => {
    for (let v = 0; v < 256; v++) expect(posteriseByte(v, 256)).toBe(v);
    expect(posteriseByte(0, 4)).toBe(0);
    expect(posteriseByte(255, 4)).toBe(255);
  });
});
