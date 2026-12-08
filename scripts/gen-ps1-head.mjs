// Generates src/face/ps1Head.ts: the low-poly head shell that closes the back of the PS1 face (see src/face/ps1Face.ts,
// "low" topology). Run with `npm run gen:ps1-head` (Node >= 22.18 imports the TypeScript sources directly). The output is
// committed; this script only needs to run when the face topology or PARAMS change. `--stdout` prints the file instead of
// writing it (the unit test compares that with the committed file), `--check` prints the counts only.
//
// Everything is in MediaPipe's canonical face space (cm, +y up, +z towards the viewer, x right in the camera picture).
//
// Method (deterministic):
//  1. The boundary of the low face (edges used by one triangle) is one loop of landmarks: the "ring". It is walked in the
//     face's own direction (counter-clockwise seen from the front) and starts at landmark 10, the forehead centre.
//  2. A piecewise ellipsoid is fitted to the face: as wide as the face, 1.2 face widths deep (back of the skull), with a
//     crown PARAMS.crownRise above the forehead ring and a skull base PARAMS.baseRise above the chin. Each ring vertex is
//     pushed onto it (the part of the vertex that is off the ellipsoid is kept and fades out quickly towards the back).
//  3. The shell is a grid with one column per ring vertex: row 0 is the ring itself, rows 1..n slide each column along
//     a great circle of the ellipsoid to the back pole (the angles are PARAMS.rowT), then a triangle fan closes the pole. The
//     triangles of a band are wound opposite to the ring's direction, so every ring edge is used once by the face and
//     once, reversed, by the shell: together they form a closed 2-manifold. The generator re-checks that.
//  4. Features are made by replacing a patch of grid cells with a closed bump (which keeps the surface closed):
//     - a wedge ear on each side, a patch of two cells at the height of the cheekbone, with a vertical ridge pushed outwards;
//     - a neck stub, a patch under the head extruded down to a flat bottom (a prism plus a fan-triangulated cap).
//  5. Materials per shell vertex: 0 skin, 1 hair (above the ear-height line, i.e. the top and back of the skull), 2 neck.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CANONICAL_FACE } from '../src/face/canonicalFace.ts';
import { PS1_FACES } from '../src/face/ps1Face.ts';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/face/ps1Head.ts');

/** Shell vertex ids in triangles are SHELL_ID_BASE + index; anything below is a face landmark index. */
export const SHELL_ID_BASE = 1024;

/** Tunables (canonical cm). */
export const PARAMS = {
  depthPerWidth: 1.2, // skull depth (forehead to the back of the head) as a multiple of the face width
  widthMargin: 0.15, // the skull is this much wider (per side) than the face ring
  frontMargin: 0.1, // the ellipsoid front sits this far in front of the most forward ring point
  crownRise: 5.5, // crown height above the highest ring point (the hairline)
  baseRise: 2.0, // skull base height above the lowest ring point (the chin)
  rowT: [0.22, 0.45, 0.68, 0.87], // position of each shell row on its way from the ring (0) to the back pole (1)
  residualFalloff: 2.5, // the ring's offset from the ellipsoid fades with (1 - t)^falloff
  ear: { row: 1, out: 2.1, back: 0.4 }, // wedge between rows `row` and `row + 1`; how far its ridge sticks out / back
  neck: { rows: [1, 3], halfCols: 3, bottomBelowRing: 4.5, taper: 0.92 }, // patch rows, columns each side of the chin, drop, narrowing
};

const P = CANONICAL_FACE.positions;
const landmark = (l) => [P[l * 3], P[l * 3 + 1], P[l * 3 + 2]];

/** The loop of boundary edges of the low face, as landmark indices, starting at landmark 10. */
export function faceBoundaryLoop(face = PS1_FACES.low) {
  const next = new Map();
  const directed = new Set();
  for (let t = 0; t < face.indices.length; t += 3) {
    const l = [0, 1, 2].map((k) => face.landmarkIndices[face.indices[t + k]]);
    for (let k = 0; k < 3; k++) directed.add(`${l[k]}>${l[(k + 1) % 3]}`);
  }
  for (const key of directed) {
    const [u, v] = key.split('>').map(Number);
    if (directed.has(`${v}>${u}`)) continue;
    if (next.has(u)) throw new Error(`landmark ${u} starts two boundary edges`);
    next.set(u, v);
  }
  const start = next.has(10) ? 10 : Math.min(...next.keys());
  const loop = [start];
  for (let v = next.get(start); v !== start; v = next.get(v)) {
    if (v === undefined || loop.length > next.size) throw new Error('the face boundary is not a single loop');
    loop.push(v);
  }
  if (loop.length !== next.size) throw new Error('the face boundary has more than one loop');
  return loop;
}

// ---- small vector helpers --------------------------------------------------------------------------------------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const mid = (a, b) => mul(add(a, b), 0.5);

/** Builds the head from the face boundary: positions, triangles (ids as documented above), materials. */
export function buildHead(params = PARAMS) {
  const ring = faceBoundaryLoop();
  const N = ring.length;
  const ringPos = ring.map(landmark);

  // ---- fitted ellipsoid
  const xs = ringPos.map((p) => p[0]);
  const ys = ringPos.map((p) => p[1]);
  const zs = ringPos.map((p) => p[2]);
  const width = Math.max(...xs) - Math.min(...xs);
  const frontZ = Math.max(...zs);
  const crownY = Math.max(...ys) + params.crownRise;
  const baseY = Math.min(...ys) + params.baseRise;
  const eyeY = (P[33 * 3 + 1] + P[263 * 3 + 1]) / 2;
  const E = {
    cx: 0,
    cy: eyeY,
    a: width / 2 + params.widthMargin,
    bUp: crownY - eyeY,
    bLow: eyeY - baseY,
  };
  const backZ = frontZ - params.depthPerWidth * width;
  const frontEllipsoidZ = frontZ + params.frontMargin;
  E.c = (frontEllipsoidZ - backZ) / 2;
  E.cz = (frontEllipsoidZ + backZ) / 2;
  const onUnit = (s) => [E.cx + E.a * s[0], E.cy + (s[1] >= 0 ? E.bUp : E.bLow) * s[1], E.cz + E.c * s[2]];
  const toUnit = (p) => {
    const n = [(p[0] - E.cx) / E.a, (p[1] - E.cy) / (p[1] >= E.cy ? E.bUp : E.bLow), (p[2] - E.cz) / E.c];
    return mul(n, 1 / len(n));
  };
  const pole = [0, 0, -1];
  const slerp = (s, t) => {
    const omega = Math.acos(Math.max(-1, Math.min(1, dot(s, pole))));
    return add(mul(s, Math.sin((1 - t) * omega) / Math.sin(omega)), mul(pole, Math.sin(t * omega) / Math.sin(omega)));
  };

  // ---- grid: rows[0] = ring landmarks (ids), rows[1..] = shell vertices
  const shell = []; // positions
  const newVertex = (p) => {
    shell.push(p);
    return SHELL_ID_BASE + shell.length - 1;
  };
  const rows = [ring.slice()];
  for (const t of params.rowT) {
    rows.push(
      ringPos.map((rim) => {
        const s = toUnit(rim);
        const resid = sub(rim, onUnit(s));
        return newVertex(add(onUnit(slerp(s, t)), mul(resid, Math.pow(1 - t, params.residualFalloff))));
      }),
    );
  }
  const poleId = newVertex(onUnit(pole));
  const R = rows.length; // rows including the ring; bands = R - 1
  const pos = (id) => (id >= SHELL_ID_BASE ? shell[id - SHELL_ID_BASE] : landmark(id));

  // Triangles; cellTris[k][j] holds the two triangles of the cell between rows k, k+1 and columns j, j+1.
  const tris = [];
  const cellTris = [];
  for (let k = 0; k < R - 1; k++) {
    cellTris.push([]);
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      const a = tris.push([rows[k][j1], rows[k][j], rows[k + 1][j]]) - 1;
      const b = tris.push([rows[k][j1], rows[k + 1][j], rows[k + 1][j1]]) - 1;
      cellTris[k].push([a, b]);
    }
  }
  for (let j = 0; j < N; j++) tris.push([rows[R - 1][(j + 1) % N], rows[R - 1][j], poleId]);

  const removed = new Set();
  const roles = new Map(); // shell id -> 'ear' | 'neck'
  const removeCells = (cells) => {
    const ts = cells.flatMap(([k, j]) => cellTris[k][(j + N) % N]);
    for (const t of ts) removed.add(t);
    return ts;
  };
  /** Directed boundary of a set of triangles as one ordered loop of ids (the direction the triangles use). */
  const holeLoop = (triIdx) => {
    const edges = new Map();
    const directed = new Set();
    for (const t of triIdx) for (let k = 0; k < 3; k++) directed.add(`${tris[t][k]}>${tris[t][(k + 1) % 3]}`);
    for (const key of directed) {
      const [u, v] = key.split('>').map(Number);
      if (!directed.has(`${v}>${u}`)) {
        if (edges.has(u)) throw new Error('patch boundary touches itself');
        edges.set(u, v);
      }
    }
    const start = Math.min(...edges.keys());
    const loop = [start];
    for (let v = edges.get(start); v !== start; v = edges.get(v)) loop.push(v);
    if (loop.length !== edges.size) throw new Error('patch boundary is not a single loop');
    return loop;
  };

  // ---- ears: wedge on a 2-cell patch beside the cheekbone landmark of each side
  const earLoops = [];
  for (const lm of [454, 234]) {
    const j = ring.indexOf(lm);
    const { row, out, back } = params.ear;
    const cells = [[row, j - 1], [row, j]];
    const patch = removeCells(cells);
    const loop = holeLoop(patch);
    // rotate so that the first three corners lie in one grid row
    const rowOf = (id) => rows.findIndex((r) => r.includes(id));
    const at = (i) => loop[(i + 6) % 6];
    let s = 0;
    while (!(rowOf(at(s)) === rowOf(at(s + 1)) && rowOf(at(s + 1)) === rowOf(at(s + 2)) && rowOf(at(s + 3)) !== rowOf(at(s)))) s++;
    const [x0, x1, x2, x3, x4, x5] = [0, 1, 2, 3, 4, 5].map((i) => at(s + i));
    const side = Math.sign(pos(lm)[0]);
    const push = [side * out, 0, -back];
    const ra = newVertex(add(mid(pos(x0), pos(x5)), push));
    const rb = newVertex(add(mid(pos(x2), pos(x3)), push));
    tris.push(
      [x0, x1, ra], [x1, rb, ra], [x1, x2, rb], [x2, x3, rb], [x3, x4, rb], [x4, ra, rb], [x4, x5, ra], [x5, x0, ra],
    );
    earLoops.push(loop);
    for (const id of [x0, x1, x2, x3, x4, x5, ra, rb]) if (id >= SHELL_ID_BASE) roles.set(id, 'ear');
  }

  // ---- neck stub: a patch under the chin, extruded down to a flat bottom
  {
    const jc = ring.indexOf(152);
    const { rows: [r0, r1], halfCols, bottomBelowRing, taper } = params.neck;
    const cells = [];
    for (let k = r0; k < r1; k++) for (let j = jc - halfCols; j < jc + halfCols; j++) cells.push([k, j]);
    const patch = removeCells(cells);
    const loop = holeLoop(patch);
    const bottomY = Math.min(...ys) - bottomBelowRing;
    const centre = loop.reduce((acc, id) => add(acc, mul(pos(id), 1 / loop.length)), [0, 0, 0]);
    const lower = loop.map((id) => {
      const p = pos(id);
      return newVertex([centre[0] + (p[0] - centre[0]) * taper, bottomY, centre[2] + (p[2] - centre[2]) * taper]);
    });
    const cap = newVertex([centre[0], bottomY, centre[2]]);
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length];
      const a2 = lower[i];
      const b2 = lower[(i + 1) % loop.length];
      tris.push([a, b, b2], [a, b2, a2], [a2, b2, cap]);
    });
    for (const id of [...loop, ...lower, cap]) if (id >= SHELL_ID_BASE) roles.set(id, 'neck');
  }

  // ---- compact: drop removed triangles and vertices left without any triangle, keep the original order
  const kept = tris.filter((_, i) => !removed.has(i));
  const used = new Set(kept.flat().filter((id) => id >= SHELL_ID_BASE));
  const remap = new Map();
  const positions = [];
  const oldOf = [];
  shell.forEach((p, i) => {
    if (!used.has(SHELL_ID_BASE + i)) return;
    remap.set(SHELL_ID_BASE + i, SHELL_ID_BASE + positions.length);
    positions.push(p);
    oldOf.push(SHELL_ID_BASE + i);
  });
  const triangles = kept.map((t) => t.map((id) => (id >= SHELL_ID_BASE ? remap.get(id) : id)));

  // ---- materials
  const earLineY = Math.min(...earLoops.flat().map((id) => pos(id)[1]));
  const materials = oldOf.map((old, i) => {
    const role = roles.get(old);
    if (role === 'neck') return 2;
    if (role === 'ear') return 0;
    return positions[i][1] > earLineY ? 1 : 0;
  });

  const all = [...ringPos, ...positions];
  const center = [0, round(E.cy, 1), round(E.cz, 1)];
  const radius = round(Math.max(...all.map((p) => len(sub(p, center)))) + 0.5, 2);

  const head = { ring, positions, triangles, materials, earLineY: round(earLineY, 3), center, radius };
  validate(head);
  return head;
}

const round = (v, digits) => Math.round(v * 10 ** digits) / 10 ** digits;

/** Throws unless face + shell form a closed, consistently oriented sphere. */
function validate(head) {
  const face = PS1_FACES.low;
  const all = [];
  for (let t = 0; t < face.indices.length; t += 3) all.push([0, 1, 2].map((k) => face.landmarkIndices[face.indices[t + k]]));
  all.push(...head.triangles);
  const directed = new Set();
  for (const t of all) {
    if (new Set(t).size !== 3) throw new Error(`degenerate triangle ${t}`);
    for (let k = 0; k < 3; k++) {
      const key = `${t[k]}>${t[(k + 1) % 3]}`;
      if (directed.has(key)) throw new Error(`directed edge ${key} used twice`);
      directed.add(key);
    }
  }
  for (const key of directed) {
    const [u, v] = key.split('>');
    if (!directed.has(`${v}>${u}`)) throw new Error(`edge ${key} has no partner: the surface is open`);
  }
  const vertices = new Set(all.flat());
  const euler = vertices.size - directed.size / 2 + all.length;
  if (euler !== 2) throw new Error(`Euler characteristic ${euler}, expected 2`);
  if (head.triangles.length + face.triangleCount < 150 || head.triangles.length + face.triangleCount > 400) {
    throw new Error(`${head.triangles.length + face.triangleCount} triangles are out of range`);
  }
}

// ---- output ----------------------------------------------------------------------------------------------------
function formatArray(values, perLine, fmt = String) {
  const lines = [];
  for (let i = 0; i < values.length; i += perLine) lines.push('  ' + values.slice(i, i + perLine).map(fmt).join(', ') + ',');
  return lines.join('\n');
}

export function render(head) {
  const faceTris = PS1_FACES.low.triangleCount;
  const total = faceTris + head.triangles.length;
  return `/*
 * Low-poly head shell for the PS1 face: ${head.positions.length} shell vertices, ${head.triangles.length} shell triangles (${total} with the
 * ${faceTris} triangles of the "low" face, see src/face/ps1Face.ts).
 *
 * GENERATED by scripts/gen-ps1-head.mjs - do not edit by hand.
 * Derived from the MediaPipe canonical face model (src/face/canonicalFace.ts): the shell is attached to the boundary loop
 * of the low face and uses the canonical landmark positions of that loop. Copyright 2020 The MediaPipe Authors. Licensed
 * under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0); changes: new geometry (skull,
 * ears and neck) built around the canonical face.
 *
 * Space: MediaPipe canonical face space, centimetres, +y up, +z towards the viewer, x to the right of the camera picture.
 *
 * Vertex ids in \`shellIndices\` share one number space:
 *   id < ${SHELL_ID_BASE}                 face landmark (0..467), a vertex of the low face; it is one of \`ring\`
 *   id >= SHELL_ID_BASE (${SHELL_ID_BASE})   shell vertex number (id - SHELL_ID_BASE), see shellVertex()
 * Together with the triangles of the low face the shell is a closed 2-manifold: every edge belongs to two triangles, the
 * shell triangles are counter-clockwise seen from outside (like the face triangles seen from the front), and the opening
 * in front is exactly the loop \`ring\` (shared vertices, no copies).
 */

/** Shell vertex ids are SHELL_ID_BASE + vertex number; smaller ids are face landmark indices. */
export const SHELL_ID_BASE = ${SHELL_ID_BASE};
export const isShellId = (id: number): boolean => id >= SHELL_ID_BASE;
export const shellVertex = (id: number): number => id - SHELL_ID_BASE;

/** Per-shell-vertex material ids. */
export const HEAD_MATERIAL_SKIN = 0;
export const HEAD_MATERIAL_HAIR = 1;
export const HEAD_MATERIAL_NECK = 2;

export interface Ps1Head {
  /** Face landmarks of the boundary loop of the low face, in order (counter-clockwise seen from the front), starting at 10. */
  readonly ring: Uint16Array;
  readonly shellVertexCount: number;
  readonly shellTriangleCount: number;
  /** xyz per shell vertex, canonical cm. */
  readonly shellPositions: Float32Array;
  /** Material per shell vertex: HEAD_MATERIAL_SKIN, _HAIR (top and back of the skull above \`earLineY\`) or _NECK. */
  readonly shellMaterials: Uint8Array;
  /** 3 ids per shell triangle (face landmark or SHELL_ID_BASE + shell vertex, see above). */
  readonly shellIndices: Uint16Array;
  /** Height of the ear-height line: hair grows above it. */
  readonly earLineY: number;
  /** Rotation pivot: the middle of the skull, canonical cm. */
  readonly center: readonly [number, number, number];
  /** Radius around \`center\` that contains the whole head (a little slack for expressions). */
  readonly radius: number;
}

const ring = new Uint16Array([
${formatArray(head.ring, 18)}
]);

const shellPositions = new Float32Array([
${formatArray(head.positions.flat(), 6, (v) => v.toFixed(4))}
]);

const shellMaterials = new Uint8Array([
${formatArray(head.materials, 32)}
]);

const shellIndices = new Uint16Array([
${formatArray(head.triangles.flat(), 15)}
]);

export const PS1_HEAD: Ps1Head = {
  ring,
  shellVertexCount: ${head.positions.length},
  shellTriangleCount: ${head.triangles.length},
  shellPositions,
  shellMaterials,
  shellIndices,
  earLineY: ${head.earLineY},
  center: [${head.center.join(', ')}],
  radius: ${head.radius},
};
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const head = buildHead();
  const faceTris = PS1_FACES.low.triangleCount;
  if (process.argv.includes('--stdout')) {
    process.stdout.write(render(head));
  } else if (process.argv.includes('--check')) {
    console.log(JSON.stringify({ shellVertices: head.positions.length, shellTriangles: head.triangles.length, total: faceTris + head.triangles.length }));
  } else {
    await writeFile(OUT, render(head));
    console.log(`shell: ${head.positions.length} vertices, ${head.triangles.length} triangles (${faceTris + head.triangles.length} with the face)`);
    console.log(`wrote ${path.relative(process.cwd(), OUT)}`);
  }
}
