// Generates src/face/ps1Face.ts: decimated, PS1-style face topologies derived from the canonical face model
// (src/face/canonicalFace.ts, MediaPipe, Apache-2.0): "mid" (about 280 triangles) and "low" (about 100). Run with
// `npm run gen:ps1-face` (Node >= 22.18 imports the TypeScript sources directly). The output is committed; this script
// only needs to run when the selection changes. `--check` prints the counts and the smallest angle without writing.
//
// Method (all deterministic, per topology; PARAMS below holds each one's tunables):
//  1. Pick a subset of the 468 landmarks: the whole face oval, the key features (eyes, brows, nose, lips), each
//     thinned so that no two chosen points are closer than a minimum spacing, then evenly spread interior points
//     (cheeks, forehead, chin) by farthest-point sampling, up to a target vertex count.
//  2. Triangulate the points with a 2D Delaunay triangulation (Bowyer-Watson, implemented below) in the canonical
//     frontal plane (x, y in cm). The canonical UV layout is a strongly distorted polar unwrap, which would give
//     badly shaped triangles; the frontal plane is close to what the camera sees. UVs are only carried along.
//  3. Drop triangles that are not inside the face oval. Every vertex is added greedily and only kept if the
//     resulting triangulation still has no angle below minAngleDeg (no slivers).
//  4. Emit triangles counter-clockwise in the frontal plane, which is also the winding of the canonical mesh.
//  5. UVs are a planar front unwrap (src/face/planarUv.ts): the same frontal x, y, scaled into [0, 1]. The canonical polar
//     UVs would give the eyes, nose and mouth very few atlas texels.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CANONICAL_FACE } from '../src/face/canonicalFace.ts';
import { planarUv } from '../src/face/planarUv.ts';
import {
  FACE_OVAL,
  KEY_LANDMARKS,
  LEFT_EYE,
  LEFT_EYEBROW,
  LIPS_INNER,
  LIPS_OUTER,
  NOSE,
  RIGHT_EYE,
  RIGHT_EYEBROW,
} from '../src/face/landmarkGroups.ts';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/face/ps1Face.ts');

/** Tunables per topology. Distances are in canonical cm (a face is about 15 cm wide). */
const PARAMS = {
  mid: {
    ovalStride: 1, // keep every n-th point of the 36-point face oval
    targetVertices: 170,
    featureSpacing: 0.7, // minimum distance between chosen feature points
    interiorSpacing: 0.9, // minimum distance of an interior fill point to any chosen point
    minAngleDeg: 18,
  },
  low: {
    ovalStride: 2,
    targetVertices: 75,
    featureSpacing: 1.0,
    interiorSpacing: 1.8,
    minAngleDeg: 15,
  },
};

const { positions } = CANONICAL_FACE;
const px = (l) => positions[l * 3];
const py = (l) => positions[l * 3 + 1];
const dist = (a, b) => Math.hypot(px(a) - px(b), py(a) - py(b));

// ---- geometry helpers ------------------------------------------------------------------------------------------
const area2 = (a, b, c) => (px(b) - px(a)) * (py(c) - py(a)) - (py(b) - py(a)) * (px(c) - px(a));

function minAngle(a, b, c) {
  const ang = (p, q, r) => {
    const ux = px(q) - px(p), uy = py(q) - py(p), vx = px(r) - px(p), vy = py(r) - py(p);
    return Math.acos((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)));
  };
  return (Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b)) * 180) / Math.PI;
}

const ovalPoly = FACE_OVAL.map((l) => [px(l), py(l)]);

function distToSegment(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / (abx * abx + aby * aby)));
  return Math.hypot(p[0] - (a[0] + t * abx), p[1] - (a[1] + t * aby));
}

function insideOrOnOval(p, eps = 1e-4) {
  let inside = false;
  for (let i = 0, j = ovalPoly.length - 1; i < ovalPoly.length; j = i++) {
    const a = ovalPoly[i], b = ovalPoly[j];
    if (distToSegment(p, a, b) <= eps) return true;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function triangleInsideOval(a, b, c) {
  const A = [px(a), py(a)], B = [px(b), py(b)], C = [px(c), py(c)];
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  return [A, B, C, mid(A, B), mid(B, C), mid(C, A), [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3]].every((p) =>
    insideOrOnOval(p),
  );
}

// ---- Delaunay (Bowyer-Watson) ----------------------------------------------------------------------------------
/** Triangulate landmark ids; returns counter-clockwise triangles [a, b, c] of ids. */
function delaunay(ids) {
  const pts = ids.map((l) => [px(l), py(l)]);
  const n = pts.length;
  // Super triangle far outside the data.
  const R = 1000;
  pts.push([0, 3 * R], [-3 * R, -3 * R], [3 * R, -3 * R]);
  const cross = (a, b, c) => (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
  const inCircle = (a, b, c, p) => {
    // a, b, c counter-clockwise; > 0 when p is strictly inside the circumcircle.
    const [ax, ay] = [pts[a][0] - pts[p][0], pts[a][1] - pts[p][1]];
    const [bx, by] = [pts[b][0] - pts[p][0], pts[b][1] - pts[p][1]];
    const [cx, cy] = [pts[c][0] - pts[p][0], pts[c][1] - pts[p][1]];
    return (
      (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay)
    );
  };
  let tris = [[n, n + 1, n + 2]];
  if (cross(n, n + 1, n + 2) < 0) tris = [[n, n + 2, n + 1]];
  for (let p = 0; p < n; p++) {
    const bad = [];
    const keep = [];
    for (const t of tris) (inCircle(t[0], t[1], t[2], p) > 1e-12 ? bad : keep).push(t);
    const edges = new Map();
    for (const t of bad) {
      for (const [u, v] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
        const rev = `${v}>${u}`;
        if (edges.has(rev)) edges.delete(rev);
        else edges.set(`${u}>${v}`, [u, v]);
      }
    }
    for (const [u, v] of edges.values()) keep.push([u, v, p]);
    tris = keep;
  }
  return tris
    .filter((t) => t.every((i) => i < n))
    .map((t) => t.map((i) => ids[i]))
    .map(([a, b, c]) => (area2(a, b, c) > 0 ? [a, b, c] : [a, c, b]));
}

// ---- vertex selection + triangulation --------------------------------------------------------------------------
/** Triangulate the ids and keep the triangles that lie inside the face oval. */
function triangulate(ids) {
  return delaunay(ids).filter(([a, b, c]) => triangleInsideOval(a, b, c));
}

/** Smallest angle (degrees) over all triangles of a point set, or 0 if the oval is not fully covered. */
function quality(ids) {
  const tris = triangulate(ids);
  let min = 180;
  for (const t of tris) min = Math.min(min, minAngle(...t));
  return { tris, min };
}

/**
 * Greedy, quality-driven selection: start from the oval and the key landmarks, then add the feature contours (in
 * priority order, thinned by FEATURE spacing) and finally evenly spread interior points (farthest-point order), each
 * only if the resulting triangulation still has no angle below MIN_ANGLE_DEG.
 */
function build(name, PARAMS) {
  const ovalIds = FACE_OVAL.filter((_, i) => i % PARAMS.ovalStride === 0);
  const ids = [...new Set([...ovalIds, ...KEY_LANDMARKS])];
  let current = quality(ids).min; // the sparse starting set has slivers; every accepted point must not make it worse
  const nearestDist = (l) => Math.min(...ids.map((c) => dist(c, l)));
  const tryAdd = (l) => {
    if (ids.includes(l)) return false;
    ids.push(l);
    const q = quality(ids).min;
    if (q >= Math.min(PARAMS.minAngleDeg, current)) {
      current = q;
      return true;
    }
    ids.pop();
    return false;
  };

  for (const group of [RIGHT_EYE, LEFT_EYE, RIGHT_EYEBROW, LEFT_EYEBROW, NOSE, LIPS_OUTER, LIPS_INNER]) {
    for (const l of group) {
      if (ids.length < PARAMS.targetVertices && nearestDist(l) >= PARAMS.featureSpacing) tryAdd(l);
    }
  }

  const candidates = [];
  for (let l = 0; l < 468; l++) if (insideOrOnOval([px(l), py(l)], 0)) candidates.push(l);
  while (ids.length < PARAMS.targetVertices) {
    const ranked = candidates
      .filter((l) => !ids.includes(l))
      .map((l) => [l, nearestDist(l)])
      .filter(([, d]) => d >= PARAMS.interiorSpacing)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const next = ranked.find(([l]) => tryAdd(l));
    if (!next) break;
  }
  const { tris, min } = quality(ids);
  if (min < PARAMS.minAngleDeg) throw new Error(`"${name}": smallest angle is ${min.toFixed(1)} deg (< ${PARAMS.minAngleDeg}); adjust the parameters`);
  return { ids, tris, min };
}

// ---- output ----------------------------------------------------------------------------------------------------
function formatArray(values, perLine, fmt = String) {
  const lines = [];
  for (let i = 0; i < values.length; i += perLine) lines.push('  ' + values.slice(i, i + perLine).map(fmt).join(', ') + ',');
  return lines.join('\n');
}

function renderTopology(name, { ids, tris }) {
  const local = new Map(ids.map((l, i) => [l, i]));
  const triIdx = tris.flatMap((t) => t.map((l) => local.get(l)));
  const uvVals = ids.flatMap((l) => planarUv(px(l), py(l)));
  return `// ${name}: ${ids.length} vertices, ${tris.length} triangles
const ${name}LandmarkIndices = new Uint16Array([
${formatArray(ids, 16)}
]);

const ${name}Uvs = new Float32Array([
${formatArray(uvVals, 8, (v) => v.toFixed(6))}
]);

const ${name}Indices = new Uint16Array([
${formatArray(triIdx, 15)}
]);
`;
}

function render(results) {
  const counts = Object.entries(results).map(([name, r]) => `"${name}" ${r.ids.length} vertices / ${r.tris.length} triangles`).join(', ');
  const header = `/*
 * Decimated PS1-style face topologies: ${counts}.
 *
 * GENERATED by scripts/gen-ps1-face.mjs - do not edit by hand.
 * Derived from the MediaPipe canonical face model (src/face/canonicalFace.ts): a subset of its landmarks,
 * re-triangulated. Copyright 2020 The MediaPipe Authors. Licensed under the Apache License, Version 2.0
 * (https://www.apache.org/licenses/LICENSE-2.0); changes: landmark subsets, new triangulations (2D Delaunay in the
 * canonical frontal plane, trimmed to the face oval), planar front-projection UVs instead of the canonical polar ones.
 *
 * landmarkIndices[i] is the face-landmark (0..467) that vertex i follows; uvs are its planar atlas UVs (origin
 * bottom-left, see src/face/planarUv.ts); indices holds 3 vertex numbers per triangle, counter-clockwise when seen
 * from the front.
 */
`;
  const entries = Object.entries(results);
  return `${header}
export type FaceDetail = 'low' | 'mid';

/** Detail levels, coarsest first. */
export const FACE_DETAILS: readonly FaceDetail[] = [${entries.map(([n]) => `'${n}'`).join(', ')}];
export const DEFAULT_FACE_DETAIL: FaceDetail = 'low';

export interface Ps1Face {
  readonly name: FaceDetail;
  readonly vertexCount: number;
  readonly triangleCount: number;
  /** Face-landmark index (0..467) followed by each vertex. */
  readonly landmarkIndices: Uint16Array;
  /** Planar front-unwrap atlas UV per vertex. */
  readonly uvs: Float32Array;
  /** 3 vertex numbers per triangle. */
  readonly indices: Uint16Array;
}

${entries.map(([name, r]) => renderTopology(name, r)).join('\n')}
export const PS1_FACES: Readonly<Record<FaceDetail, Ps1Face>> = {
${entries
  .map(
    ([name, r]) => `  ${name}: {
    name: '${name}',
    vertexCount: ${r.ids.length},
    triangleCount: ${r.tris.length},
    landmarkIndices: ${name}LandmarkIndices,
    uvs: ${name}Uvs,
    indices: ${name}Indices,
  },`,
  )
  .join('\n')}
};
`;
}

const results = Object.fromEntries(Object.entries(PARAMS).map(([name, params]) => [name, build(name, params)]));
if (process.argv.includes('--check')) {
  for (const [name, r] of Object.entries(results)) {
    console.log(JSON.stringify({ name, vertices: r.ids.length, triangles: r.tris.length, minAngle: r.min }));
  }
} else {
  // "low" is listed first (coarsest first)
  const ordered = { low: results.low, mid: results.mid };
  await writeFile(OUT, render(ordered));
  for (const [name, r] of Object.entries(ordered)) {
    console.log(`${name}: ${r.ids.length} vertices, ${r.tris.length} triangles, smallest angle ${r.min.toFixed(1)} deg`);
  }
  console.log(`wrote ${path.relative(process.cwd(), OUT)}`);
}
