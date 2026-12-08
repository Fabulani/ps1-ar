import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CANONICAL_FACE } from './canonicalFace';
import { FACE_OVAL } from './landmarkGroups';
import { PS1_FACES } from './ps1Face';
import {
  HEAD_MATERIAL_HAIR,
  HEAD_MATERIAL_NECK,
  HEAD_MATERIAL_SKIN,
  PS1_HEAD,
  SHELL_ID_BASE,
  isShellId,
  shellVertex,
} from './ps1Head';

const low = PS1_FACES.low;
const head = PS1_HEAD;

type Tri = readonly [number, number, number];

/** Face triangles of the low topology in the shared id space (face landmark index, or SHELL_ID_BASE + shell vertex). */
function faceTriangles(): Tri[] {
  const out: Tri[] = [];
  for (let t = 0; t < low.indices.length; t += 3) {
    out.push([low.landmarkIndices[low.indices[t]!]!, low.landmarkIndices[low.indices[t + 1]!]!, low.landmarkIndices[low.indices[t + 2]!]!]);
  }
  return out;
}

function shellTriangles(): Tri[] {
  const out: Tri[] = [];
  for (let t = 0; t < head.shellIndices.length; t += 3) {
    out.push([head.shellIndices[t]!, head.shellIndices[t + 1]!, head.shellIndices[t + 2]!]);
  }
  return out;
}

const allTriangles = (): Tri[] => [...faceTriangles(), ...shellTriangles()];

function position(id: number): [number, number, number] {
  if (isShellId(id)) {
    const v = shellVertex(id);
    return [head.shellPositions[v * 3]!, head.shellPositions[v * 3 + 1]!, head.shellPositions[v * 3 + 2]!];
  }
  const p = CANONICAL_FACE.positions;
  return [p[id * 3]!, p[id * 3 + 1]!, p[id * 3 + 2]!];
}

const edgeKey = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** The face's boundary: directed edges used by exactly one triangle, chained into one loop (landmark indices). */
function faceBoundaryLoop(): number[] {
  const directed = new Set<string>();
  for (const [a, b, c] of faceTriangles()) for (const [u, v] of [[a, b], [b, c], [c, a]] as const) directed.add(`${u}>${v}`);
  const next = new Map<number, number>();
  for (const key of directed) {
    const [u, v] = key.split('>').map(Number) as [number, number];
    if (!directed.has(`${v}>${u}`)) {
      expect(next.has(u), `boundary vertex ${u} starts two boundary edges`).toBe(false);
      next.set(u, v);
    }
  }
  const start = Math.min(...next.keys());
  const loop = [start];
  for (let v = next.get(start)!; v !== start; v = next.get(v)!) loop.push(v);
  expect(loop.length, 'the boundary is a single loop').toBe(next.size);
  return loop;
}

describe('PS1 head shell: size and indices', () => {
  it('has 150 to 400 triangles together with the low face', () => {
    const total = low.triangleCount + head.shellTriangleCount;
    expect(total).toBeGreaterThanOrEqual(150);
    expect(total).toBeLessThanOrEqual(400);
    expect(head.shellIndices.length).toBe(head.shellTriangleCount * 3);
    expect(head.shellPositions.length).toBe(head.shellVertexCount * 3);
    expect(head.shellMaterials.length).toBe(head.shellVertexCount);
  });

  it('keeps every id in range: face ids are landmarks of the low face, shell ids are shell vertices', () => {
    const lowLandmarks = new Set(low.landmarkIndices);
    const used = new Set<number>();
    for (const tri of shellTriangles()) {
      expect(new Set(tri).size, 'no degenerate triangle').toBe(3);
      for (const id of tri) {
        if (isShellId(id)) {
          expect(shellVertex(id)).toBeLessThan(head.shellVertexCount);
          used.add(shellVertex(id));
        } else {
          expect(id).toBeLessThan(468);
          expect(lowLandmarks.has(id), `landmark ${id} is a low-face vertex`).toBe(true);
        }
      }
    }
    expect(used.size, 'every shell vertex belongs to a triangle').toBe(head.shellVertexCount);
    expect(SHELL_ID_BASE).toBeGreaterThanOrEqual(468);
    expect(head.shellVertexCount + SHELL_ID_BASE).toBeLessThanOrEqual(0xffff);
    expect(isShellId(467)).toBe(false);
    expect(isShellId(SHELL_ID_BASE)).toBe(true);
    expect(shellVertex(SHELL_ID_BASE + 5)).toBe(5);
  });

  it('only uses finite shell positions in canonical cm', () => {
    for (const v of head.shellPositions) expect(Number.isFinite(v)).toBe(true);
    for (const m of head.shellMaterials) expect([HEAD_MATERIAL_SKIN, HEAD_MATERIAL_HAIR, HEAD_MATERIAL_NECK]).toContain(m);
  });
});

describe('PS1 head shell: closed, consistently oriented 2-manifold', () => {
  it('shares every undirected edge between exactly two triangles', () => {
    const count = new Map<string, number>();
    for (const [a, b, c] of allTriangles()) {
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) count.set(edgeKey(u, v), (count.get(edgeKey(u, v)) ?? 0) + 1);
    }
    const bad = [...count].filter(([, n]) => n !== 2);
    expect(bad).toEqual([]);
  });

  it('uses each directed edge once (all triangles wind the same way round the surface)', () => {
    const seen = new Set<string>();
    for (const [a, b, c] of allTriangles()) {
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
        const key = `${u}>${v}`;
        expect(seen.has(key), `directed edge ${key} used twice`).toBe(false);
        seen.add(key);
      }
    }
  });

  it('is a topological sphere (Euler characteristic 2) whose vertex fans are single cycles', () => {
    const tris = allTriangles();
    const vertices = new Set<number>();
    const edges = new Set<string>();
    const next = new Map<number, Map<number, number>>(); // per vertex: link edges b -> c of triangles (v, b, c)
    for (const [a, b, c] of tris) {
      for (const [v, p, q] of [[a, b, c], [b, c, a], [c, a, b]] as const) {
        vertices.add(v);
        edges.add(edgeKey(v, p));
        const link = next.get(v) ?? new Map<number, number>();
        expect(link.has(p), `vertex ${v}: two triangles leave through ${p}`).toBe(false);
        link.set(p, q);
        next.set(v, link);
      }
    }
    expect(vertices.size - edges.size + tris.length).toBe(2);
    for (const [v, link] of next) {
      const start = link.keys().next().value!;
      let n = 1;
      for (let p = link.get(start)!; p !== start; p = link.get(p)!) {
        n++;
        expect(n, `vertex ${v} fan does not close`).toBeLessThanOrEqual(link.size);
      }
      expect(n, `vertex ${v} has more than one fan`).toBe(link.size);
    }
  });

  it('points the outward normals away from the centroid', () => {
    const tris = allTriangles();
    const ids = new Set(tris.flat());
    const c = [0, 0, 0];
    for (const id of ids) position(id).forEach((v, k) => (c[k] = c[k]! + v / ids.size));
    let outward = 0;
    let volume = 0;
    for (const [a, b, d] of tris) {
      const A = position(a);
      const B = position(b);
      const D = position(d);
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]] as const;
      const v = [D[0] - A[0], D[1] - A[1], D[2] - A[2]] as const;
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const mid = [(A[0] + B[0] + D[0]) / 3 - c[0]!, (A[1] + B[1] + D[1]) / 3 - c[1]!, (A[2] + B[2] + D[2]) / 3 - c[2]!];
      if (n[0]! * mid[0]! + n[1]! * mid[1]! + n[2]! * mid[2]! > 0) outward++;
      volume += (A[0] * (B[1] * D[2] - B[2] * D[1]) - A[1] * (B[0] * D[2] - B[2] * D[0]) + A[2] * (B[0] * D[1] - B[1] * D[0])) / 6;
    }
    expect(outward / tris.length).toBeGreaterThan(0.9);
    expect(volume).toBeGreaterThan(0); // positive signed volume: the winding is outward overall
  });
});

describe('PS1 head shell: the front opening is the face boundary', () => {
  it('lists the boundary loop of the low face, in order', () => {
    const loop = faceBoundaryLoop();
    expect(head.ring.length).toBe(loop.length);
    const at = loop.indexOf(head.ring[0]!);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(Array.from(head.ring)).toEqual([...loop.slice(at), ...loop.slice(0, at)]);
    // the boundary of the low face is made of oval landmarks
    for (const l of loop) expect(FACE_OVAL).toContain(l);
  });

  it('closes that loop with shell triangles that traverse every ring edge the other way round', () => {
    const ring = Array.from(head.ring);
    const shellDirected = new Set<string>();
    for (const [a, b, c] of shellTriangles()) for (const [u, v] of [[a, b], [b, c], [c, a]] as const) shellDirected.add(`${u}>${v}`);
    ring.forEach((l, i) => {
      const n = ring[(i + 1) % ring.length]!;
      expect(shellDirected.has(`${n}>${l}`), `ring edge ${l}->${n} is closed by the shell`).toBe(true);
    });
  });

  it('shares the ring landmarks instead of duplicating them (no shell vertex sits on a ring landmark)', () => {
    const ring = Array.from(head.ring).map(position);
    for (let v = 0; v < head.shellVertexCount; v++) {
      const p = [head.shellPositions[v * 3]!, head.shellPositions[v * 3 + 1]!, head.shellPositions[v * 3 + 2]!];
      for (const r of ring) expect(Math.hypot(p[0]! - r[0], p[1]! - r[1], p[2]! - r[2])).toBeGreaterThan(0.05);
    }
  });
});

describe('PS1 head shell: shape', () => {
  const bounds = (): { min: number[]; max: number[] } => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < head.shellVertexCount; v++) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, head.shellPositions[v * 3 + k]!);
        max[k] = Math.max(max[k]!, head.shellPositions[v * 3 + k]!);
      }
    }
    return { min, max };
  };

  const ringBounds = (): { width: number; minY: number; maxY: number; frontZ: number } => {
    const pts = Array.from(head.ring).map(position);
    return {
      width: Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])),
      minY: Math.min(...pts.map((p) => p[1])),
      maxY: Math.max(...pts.map((p) => p[1])),
      frontZ: Math.max(...pts.map((p) => p[2])),
    };
  };

  it('reaches back 1.1 to 1.3 face widths behind the front of the face', () => {
    const r = ringBounds();
    const depth = r.frontZ - bounds().min[2]!;
    expect(depth / r.width).toBeGreaterThan(1.1);
    expect(depth / r.width).toBeLessThan(1.3);
  });

  it('rises above the forehead and has a neck below the chin', () => {
    const r = ringBounds();
    expect(bounds().max[1]!).toBeGreaterThan(r.maxY + 3);
    expect(bounds().min[1]!).toBeLessThan(r.minY - 2);
  });

  it('has a wedge ear on each side, roughly at eye level and outside the face width', () => {
    const r = ringBounds();
    const eyeY = (CANONICAL_FACE.positions[33 * 3 + 1]! + CANONICAL_FACE.positions[263 * 3 + 1]!) / 2;
    for (const side of [-1, 1]) {
      const ears: number[][] = [];
      for (let v = 0; v < head.shellVertexCount; v++) {
        const p = [head.shellPositions[v * 3]!, head.shellPositions[v * 3 + 1]!, head.shellPositions[v * 3 + 2]!];
        if (side * p[0]! > r.width / 2 + 0.5 && Math.abs(p[1]! - eyeY) < 5) ears.push(p);
      }
      expect(ears.length, `ear vertices on side ${side}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps the head left-right symmetric', () => {
    const key = (x: number, y: number, z: number): string => `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
    const set = new Set<string>();
    for (let v = 0; v < head.shellVertexCount; v++) {
      set.add(key(head.shellPositions[v * 3]!, head.shellPositions[v * 3 + 1]!, head.shellPositions[v * 3 + 2]!));
    }
    let mirrored = 0;
    for (let v = 0; v < head.shellVertexCount; v++) {
      if (set.has(key(-head.shellPositions[v * 3]!, head.shellPositions[v * 3 + 1]!, head.shellPositions[v * 3 + 2]!))) mirrored++;
    }
    expect(mirrored / head.shellVertexCount).toBeGreaterThan(0.95);
  });

  it('assigns materials: hair on top and back above the ear line, neck stub below, skin elsewhere', () => {
    const count = [0, 0, 0];
    let neckLowest = Infinity;
    for (let v = 0; v < head.shellVertexCount; v++) {
      const m = head.shellMaterials[v]!;
      count[m] = count[m]! + 1;
      const y = head.shellPositions[v * 3 + 1]!;
      const z = head.shellPositions[v * 3 + 2]!;
      if (m === HEAD_MATERIAL_HAIR) {
        expect(y, 'hair is above the ear-height line').toBeGreaterThan(head.earLineY);
        expect(z, 'hair is behind the front of the face').toBeLessThan(ringBounds().frontZ);
      }
      if (m === HEAD_MATERIAL_NECK) neckLowest = Math.min(neckLowest, y);
    }
    expect(neckLowest, 'the neck reaches well below the chin').toBeLessThan(ringBounds().minY - 3);
    expect(count[HEAD_MATERIAL_SKIN]).toBeGreaterThan(0);
    expect(count[HEAD_MATERIAL_HAIR]).toBeGreaterThan(count[HEAD_MATERIAL_SKIN]! / 2);
    expect(count[HEAD_MATERIAL_NECK]).toBeGreaterThanOrEqual(4);
  });

  it('exposes a pivot inside the head and a bounding radius that contains every vertex', () => {
    const [cx, cy, cz] = head.center;
    expect(Math.abs(cx)).toBeLessThan(0.5);
    let far = 0;
    for (const id of new Set(allTriangles().flat())) {
      const p = position(id);
      far = Math.max(far, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz));
    }
    expect(head.radius).toBeGreaterThanOrEqual(far - 1e-3);
    expect(head.radius).toBeLessThan(far + 1);
  });
});

describe('scripts/gen-ps1-head.mjs', () => {
  it('is deterministic and the committed src/face/ps1Head.ts is its output', () => {
    const script = fileURLToPath(new URL('../../scripts/gen-ps1-head.mjs', import.meta.url));
    const committed = readFileSync(fileURLToPath(new URL('./ps1Head.ts', import.meta.url)), 'utf8');
    const run = (): string => execFileSync(process.execPath, [script, '--stdout'], { encoding: 'utf8' });
    const first = run();
    expect(run()).toBe(first);
    expect(first).toBe(committed);
  });
});
