import { describe, expect, it } from 'vitest';
import { CANONICAL_FACE } from './canonicalFace';
import { FACE_OVAL } from './landmarkGroups';
import { PS1_FACE } from './ps1Face';

const { vertexCount, triangleCount, landmarkIndices, uvs, indices } = PS1_FACE;

const uv = (i: number): [number, number] => [uvs[i * 2]!, uvs[i * 2 + 1]!];
/** Canonical frontal position (x right, y up, centimetres) of local vertex i: the space the topology is triangulated in. */
const xy = (i: number): [number, number] => {
  const l = landmarkIndices[i]!;
  return [CANONICAL_FACE.positions[l * 3]!, CANONICAL_FACE.positions[l * 3 + 1]!];
};
const tri = (t: number): [number, number, number] => [indices[t * 3]!, indices[t * 3 + 1]!, indices[t * 3 + 2]!];

/** Signed area x2 (y up): positive = counter-clockwise. */
function area2(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Face oval as a polygon in the canonical frontal plane (cm). */
const oval: [number, number][] = FACE_OVAL.map((l) => [CANONICAL_FACE.positions[l * 3]!, CANONICAL_FACE.positions[l * 3 + 1]!]);

function distToSegment(p: [number, number], a: [number, number], b: [number, number]): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / (abx * abx + aby * aby)));
  return Math.hypot(p[0] - (a[0] + t * abx), p[1] - (a[1] + t * aby));
}

/** Inside the polygon, or within `eps` of its boundary. */
function insideOrOn(p: [number, number], poly: [number, number][], eps = 1e-3): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (distToSegment(p, a, b) <= eps) return true;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function minAngleDeg(a: [number, number], b: [number, number], c: [number, number]): number {
  const ang = (p: [number, number], q: [number, number], r: [number, number]) => {
    const ux = q[0] - p[0];
    const uy = q[1] - p[1];
    const vx = r[0] - p[0];
    const vy = r[1] - p[1];
    return Math.acos((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)));
  };
  return (Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b)) * 180) / Math.PI;
}

describe('PS1 face topology', () => {
  it('has the documented counts and typed arrays', () => {
    expect(vertexCount).toBeGreaterThanOrEqual(120);
    expect(vertexCount).toBeLessThanOrEqual(200);
    expect(triangleCount).toBeGreaterThanOrEqual(200);
    expect(triangleCount).toBeLessThanOrEqual(350);
    expect(landmarkIndices).toBeInstanceOf(Uint16Array);
    expect(landmarkIndices.length).toBe(vertexCount);
    expect(uvs).toBeInstanceOf(Float32Array);
    expect(uvs.length).toBe(vertexCount * 2);
    expect(indices).toBeInstanceOf(Uint16Array);
    expect(indices.length).toBe(triangleCount * 3);
  });

  it('uses unique, valid face-mesh landmark indices (< 468, no iris points)', () => {
    expect(new Set(landmarkIndices).size).toBe(vertexCount);
    for (const l of landmarkIndices) {
      expect(Number.isInteger(l)).toBe(true);
      expect(l).toBeGreaterThanOrEqual(0);
      expect(l).toBeLessThan(468);
    }
  });

  it('copies the canonical UV of each chosen landmark', () => {
    for (let i = 0; i < vertexCount; i++) {
      const l = landmarkIndices[i]!;
      expect(uvs[i * 2]).toBe(CANONICAL_FACE.uvs[l * 2]);
      expect(uvs[i * 2 + 1]).toBe(CANONICAL_FACE.uvs[l * 2 + 1]);
    }
  });

  it('keeps the whole face oval and the key features', () => {
    const chosen = new Set(landmarkIndices);
    for (const l of FACE_OVAL) expect(chosen.has(l), `oval landmark ${l}`).toBe(true);
    // eye corners, brow ends, nose tip + bridge, mouth corners, lip centres, chin, forehead
    for (const l of [33, 133, 362, 263, 46, 276, 4, 168, 61, 291, 0, 17, 13, 14, 152, 10]) {
      expect(chosen.has(l), `feature landmark ${l}`).toBe(true);
    }
  });

  it('references only existing vertices, with distinct corners, and uses every vertex', () => {
    const used = new Set<number>();
    for (let t = 0; t < triangleCount; t++) {
      const corners = tri(t);
      expect(new Set(corners).size).toBe(3);
      for (const i of corners) {
        expect(i).toBeLessThan(vertexCount);
        used.add(i);
      }
    }
    expect(used.size).toBe(vertexCount);
  });

  it('keeps every triangle inside the face oval (corners, edge midpoints, centroid)', () => {
    for (let t = 0; t < triangleCount; t++) {
      const [a, b, c] = tri(t).map(xy) as [[number, number], [number, number], [number, number]];
      const pts: [number, number][] = [
        a, b, c,
        [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2],
        [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2],
        [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3],
      ];
      for (const p of pts) expect(insideOrOn(p, oval), `triangle ${t} at ${p}`).toBe(true);
    }
  });

  it('has consistent counter-clockwise winding (same as the canonical mesh)', () => {
    const directed = new Set<string>();
    for (let t = 0; t < triangleCount; t++) {
      const [a, b, c] = tri(t);
      expect(area2(xy(a), xy(b), xy(c)), `triangle ${t}`).toBeGreaterThan(0);
      expect(area2(uv(a), uv(b), uv(c)), `triangle ${t} in UV space (atlas)`).toBeGreaterThan(0);
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
        const key = `${p}>${q}`;
        // a directed edge used twice would mean two neighbours disagree about the winding
        expect(directed.has(key), `directed edge ${key}`).toBe(false);
        directed.add(key);
      }
    }
  });

  it('is an edge-manifold surface with boundary (each edge in 1 or 2 triangles, boundary vertices in one loop)', () => {
    const edgeCount = new Map<string, number>();
    for (let t = 0; t < triangleCount; t++) {
      const [a, b, c] = tri(t);
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
        const key = p < q ? `${p}-${q}` : `${q}-${p}`;
        edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
      }
    }
    const boundaryDegree = new Map<number, number>();
    for (const [key, n] of edgeCount) {
      expect(n === 1 || n === 2, `edge ${key} used ${n} times`).toBe(true);
      if (n === 1) {
        for (const v of key.split('-').map(Number)) boundaryDegree.set(v, (boundaryDegree.get(v) ?? 0) + 1);
      }
    }
    // Manifold boundary: every boundary vertex touches exactly two boundary edges (no pinch points).
    for (const [v, d] of boundaryDegree) expect(d, `boundary vertex ${v}`).toBe(2);
    expect(boundaryDegree.size).toBeGreaterThanOrEqual(FACE_OVAL.length);
  });

  it('has no sliver triangles and no huge ones (PS1-like sizes)', () => {
    let minAngle = Infinity;
    let maxEdge = 0;
    for (let t = 0; t < triangleCount; t++) {
      const [a, b, c] = tri(t).map(xy) as [[number, number], [number, number], [number, number]];
      minAngle = Math.min(minAngle, minAngleDeg(a, b, c));
      maxEdge = Math.max(maxEdge, Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(b[0] - c[0], b[1] - c[1]), Math.hypot(c[0] - a[0], c[1] - a[1]));
    }
    expect(minAngle).toBeGreaterThanOrEqual(15);
    expect(maxEdge).toBeLessThanOrEqual(4.5); // cm; a face is about 15 cm wide
  });

  it('covers the oval area (triangle areas add up to the polygon, no gaps or overlaps)', () => {
    let total = 0;
    for (let t = 0; t < triangleCount; t++) {
      const [a, b, c] = tri(t);
      total += area2(xy(a), xy(b), xy(c)) / 2;
    }
    let poly = 0;
    for (let i = 0, j = oval.length - 1; i < oval.length; j = i++) poly += oval[j]![0] * oval[i]![1] - oval[i]![0] * oval[j]![1];
    poly = Math.abs(poly) / 2;
    expect(total / poly).toBeGreaterThan(0.97);
    expect(total / poly).toBeLessThan(1.001);
  });
});
