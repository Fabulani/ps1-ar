import { test, expect } from '@playwright/test';
import { quantiseChannel } from '../../src/psx/ditherQuantise';
import {
  affineUv,
  atlasTexel,
  DEFAULT_LIGHT,
  faceNormal,
  flatShade,
  gouraudShade,
  perspectiveUv,
  type Bary,
  type Uv3,
} from '../../src/render/ps1Math';
import {
  BG,
  cellRgb,
  flatAtlas,
  gradientAtlas,
  LOW_H,
  LOW_W,
  locate,
  meshSpec,
  openMeshPage,
  showMesh,
  VIEW_H,
  VIEW_W,
  type Vert,
} from './mesh';

/**
 * Shader pixel tests of the PS1 surface material (src/render/Ps1Material.ts + shaders/ps1.*.glsl), through the
 * `?test=ps1mesh` page: known meshes are drawn into the 80x60 low-res target (320x240 viewport, rows=60, factor 4)
 * and every low-res cell is compared with the TypeScript reference in src/render/ps1Math.ts. The camera substitute is
 * a flat grey (128) and screen-pass dither/quantising are off, so a cell's bytes are the target's bytes.
 */
test.use({ viewport: { width: VIEW_W, height: VIEW_H } });

const isBackground = (rgb: readonly number[]) => rgb.every((v) => Math.abs(v - BG) <= 1);

test.describe('(a) vertex snap', () => {
  // Sub-pixel vertex positions, deliberately different w (the snap works on NDC and scales back by w).
  const verts: Vert[] = [
    { px: [10.3, 8.4], w: 1, uv: [0, 0] },
    { px: [41.6, 12.7], w: 2.5, uv: [1, 0] },
    { px: [22.2, 40.35], w: 4, uv: [0, 1] },
  ];
  const tris: [number, number, number][] = [[0, 1, 2]];
  const spec = meshSpec(verts, tris, flatAtlas(8, [250, 40, 40]));

  async function covered(page: import('@playwright/test').Page, snapOn: boolean) {
    await openMeshPage(page, { vertexSnap: snapOn, affine: 0 });
    const f = await showMesh(page, spec);
    const observed = new Map<string, boolean>();
    const predicted = new Map<string, boolean>();
    let ambiguous = 0;
    for (let j = 0; j < LOW_H; j++) {
      for (let i = 0; i < LOW_W; i++) {
        const rgb = cellRgb(f, i, j);
        const red = rgb[0] > 200 && rgb[1] < 80;
        expect(red || isBackground(rgb), `cell ${i},${j} is neither triangle nor background: ${rgb}`).toBe(true);
        observed.set(`${i},${j}`, red);
        const hit = locate(verts, tris, i, j, snapOn);
        if (hit.ambiguous) ambiguous++;
        else predicted.set(`${i},${j}`, hit.tri >= 0);
      }
    }
    return { observed, predicted, ambiguous };
  }

  test('with snap on the covered cells equal the prediction for the snapped triangle', async ({ page }) => {
    const { observed, predicted, ambiguous } = await covered(page, true);
    expect(ambiguous).toBeLessThan(60); // only the cells right on an edge are skipped
    let inside = 0;
    for (const [key, want] of predicted) {
      expect(observed.get(key), `cell ${key}`).toBe(want);
      if (want) inside++;
    }
    expect(inside).toBeGreaterThan(300);
  });

  test('with snap off they equal the prediction for the unsnapped triangle, and differ from the snapped one', async ({ page }) => {
    const off = await covered(page, false);
    for (const [key, want] of off.predicted) expect(off.observed.get(key), `cell ${key}`).toBe(want);
    // The two coverages must really differ for this triangle, or the test could not tell snap on from off.
    let differing = 0;
    for (let j = 0; j < LOW_H; j++) {
      for (let i = 0; i < LOW_W; i++) {
        const a = locate(verts, tris, i, j, true);
        const b = locate(verts, tris, i, j, false);
        if (!a.ambiguous && !b.ambiguous && (a.tri >= 0) !== (b.tri >= 0)) differing++;
      }
    }
    expect(differing).toBeGreaterThanOrEqual(8);
    const on = await covered(page, true);
    let observedDiffers = 0;
    for (const key of off.observed.keys()) if (off.observed.get(key) !== on.observed.get(key)) observedDiffers++;
    expect(observedDiffers).toBeGreaterThanOrEqual(8);
  });
});

test.describe('(b) affine texture mapping', () => {
  // A quad tilted strongly into the screen: left edge at w = 1, right edge at w = 6 (UV runs 0..1 across it).
  const verts: Vert[] = [
    { px: [8, 12], w: 1, uv: [0, 0] },
    { px: [72, 6], w: 6, uv: [1, 0] },
    { px: [72, 54], w: 6, uv: [1, 1] },
    { px: [8, 48], w: 1, uv: [0, 1] },
  ];
  const tris: [number, number, number][] = [[0, 1, 2], [0, 2, 3]];
  const SIZE = 64;
  const STEP = 4; // texel (tx, ty) -> R = 4 tx, G = 4 ty (max 252)
  const spec = meshSpec(verts, tris, gradientAtlas(SIZE, STEP));

  function expectedTexels(i: number, j: number): { persp: [number, number]; aff: [number, number]; margin: number } | null {
    const hit = locate(verts, tris, i, j, false);
    if (hit.tri < 0) return null;
    const t = tris[hit.tri]!;
    const uvs = t.map((k) => verts[k]!.uv) as unknown as Uv3;
    const ws = t.map((k) => verts[k]!.w) as [number, number, number];
    const b: Bary = hit.bary;
    const p = perspectiveUv(b, uvs, ws);
    const a = affineUv(b, uvs);
    // distance (in texels) of both lookups from the nearest texel boundary: keep them away from it
    const frac = (v: number) => Math.abs(((v * SIZE) % 1) - 0.5); // 0.5 = right on a boundary
    const margin = Math.min(0.5 - frac(p[0]), 0.5 - frac(p[1]), 0.5 - frac(a[0]), 0.5 - frac(a[1]));
    return { persp: atlasTexel(p, SIZE), aff: atlasTexel(a, SIZE), margin };
  }

  for (const affine of [1, 0]) {
    test(`affine=${affine} matches the ${affine ? 'affine' : 'perspective-correct'} prediction where the two differ by > 2 texels`, async ({ page }) => {
      await openMeshPage(page, { vertexSnap: false, affine });
      const f = await showMesh(page, spec);
      let checked = 0;
      for (let j = 0; j < LOW_H; j++) {
        for (let i = 0; i < LOW_W; i++) {
          const e = expectedTexels(i, j);
          if (!e || e.margin < 0.1) continue;
          const sep = Math.max(Math.abs(e.persp[0] - e.aff[0]), Math.abs(e.persp[1] - e.aff[1]));
          if (sep <= 2) continue;
          const want = affine ? e.aff : e.persp;
          const [r, g] = cellRgb(f, i, j);
          expect([r, g], `cell ${i},${j} (perspective texel ${e.persp}, affine texel ${e.aff})`).toEqual([want[0] * STEP, want[1] * STEP]);
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(200);
    });
  }

  test('affine=0.5 lands between the two', async ({ page }) => {
    await openMeshPage(page, { vertexSnap: false, affine: 0.5 });
    const f = await showMesh(page, spec);
    let checked = 0;
    for (let j = 0; j < LOW_H; j++) {
      for (let i = 0; i < LOW_W; i++) {
        const e = expectedTexels(i, j);
        if (!e || e.margin < 0.1 || Math.abs(e.persp[0] - e.aff[0]) < 8) continue;
        const r = cellRgb(f, i, j)[0] / STEP;
        const lo = Math.min(e.persp[0], e.aff[0]);
        const hi = Math.max(e.persp[0], e.aff[0]);
        expect(r).toBeGreaterThan(lo + 1);
        expect(r).toBeLessThan(hi - 1);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });
});

test.describe('(c) nearest atlas sampling', () => {
  test('returns exact texel colours, never a blend', async ({ page }) => {
    // 8x8 atlas, every texel a distinct colour, magnified to 8 x 6 low-res cells per texel.
    const SIZE = 8;
    const colour = (tx: number, ty: number): [number, number, number] => [30 + tx * 25, 40 + ty * 25, 7 + (ty * SIZE + tx) * 3];
    const rgba: number[] = [];
    for (let ty = 0; ty < SIZE; ty++) for (let tx = 0; tx < SIZE; tx++) rgba.push(...colour(tx, ty), 255);
    const verts: Vert[] = [
      { px: [8, 6], w: 1, uv: [0, 0] },
      { px: [72, 6], w: 1, uv: [1, 0] },
      { px: [72, 54], w: 1, uv: [1, 1] },
      { px: [8, 54], w: 1, uv: [0, 1] },
    ];
    const tris: [number, number, number][] = [[0, 1, 2], [0, 2, 3]];
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, meshSpec(verts, tris, { size: SIZE, rgba }));
    let checked = 0;
    for (let j = 7; j < 53; j++) {
      for (let i = 9; i < 71; i++) {
        const hit = locate(verts, tris, i, j, false);
        if (hit.tri < 0 || hit.ambiguous) continue;
        const uv: [number, number] = [(i + 0.5 - 8) / 64, (j + 0.5 - 6) / 48];
        const [tx, ty] = atlasTexel(uv, SIZE);
        expect(cellRgb(f, i, j), `cell ${i},${j} -> texel ${tx},${ty}`).toEqual(colour(tx, ty));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(2000);
  });
});

test.describe('(d) display-space colour', () => {
  const tri = (atlas: ReturnType<typeof flatAtlas>, lighting: boolean): ReturnType<typeof meshSpec> =>
    meshSpec(
      [
        { px: [10, 8], w: 1, uv: [0.2, 0.2], normal: [0, 0, 1] },
        { px: [70, 8], w: 1, uv: [0.8, 0.2], normal: [0, 0, 1] },
        { px: [40, 52], w: 1, uv: [0.5, 0.8], normal: [0, 0, 1] },
      ],
      [[0, 1, 2]],
      atlas,
      lighting,
    );

  test('a flat atlas colour (200, 100, 50) comes out unchanged with lighting off and 256 levels', async ({ page }) => {
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, tri(flatAtlas(16, [200, 100, 50]), false));
    for (const [i, j] of [[40, 20], [30, 15], [50, 15], [40, 40]] as const) {
      expect(cellRgb(f, i, j)).toEqual([200, 100, 50]);
    }
    expect(isBackground(cellRgb(f, 2, 2))).toBe(true);
  });

  test('with 32 colour levels the value is only quantised (no gamma, no linear round trip)', async ({ page }) => {
    await openMeshPage(page, { vertexSnap: false, affine: 0, colorReduce: true, colorLevels: 32, dither: false });
    const f = await showMesh(page, tri(flatAtlas(16, [200, 100, 50]), false));
    expect(cellRgb(f, 40, 20)).toEqual([200, 100, 50].map((v) => Math.round(quantiseChannel(v / 255, 32, 0) * 255)));
  });
});

test.describe('(e) Gouraud lighting', () => {
  const { toLight, ambient, fullLit } = DEFAULT_LIGHT;
  const rgb: [number, number, number] = [200, 160, 120];

  const flatTriangle = (normal: [number, number, number]): Vert[] => [
    { px: [10, 8], w: 1, uv: [0.2, 0.2], normal },
    { px: [70, 8], w: 1, uv: [0.8, 0.2], normal },
    { px: [40, 52], w: 1, uv: [0.5, 0.8], normal },
  ];
  const sin60 = Math.sin(Math.PI / 3);

  test('a surface facing the camera keeps its atlas colour exactly (lighting on, 256 levels, no dither)', async ({ page }) => {
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    for (const colour of [[200, 160, 120], [255, 255, 255], [17, 99, 241]] as const) {
      const verts = flatTriangle([0, 0, 1]);
      const f = await showMesh(page, meshSpec(verts, [[0, 1, 2]], flatAtlas(16, colour), true));
      for (const [i, j] of [[40, 20], [30, 15], [50, 15], [40, 40]] as const) expect(cellRgb(f, i, j)).toEqual([...colour]);
    }
  });

  test('a surface tilted 60 degrees away from the light comes out darker, by the reference amount', async ({ page }) => {
    const [lx, ly] = toLight;
    const len = Math.hypot(lx, ly);
    const away: [number, number, number] = [(-lx / len) * sin60, (-ly / len) * sin60, 0.5];
    const shade = gouraudShade(away, toLight, ambient, fullLit);
    expect(shade).toBeLessThan(0.9);
    expect(shade).toBeGreaterThanOrEqual(ambient);
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, meshSpec(flatTriangle(away), [[0, 1, 2]], flatAtlas(16, rgb), true));
    const got = cellRgb(f, 40, 20);
    rgb.forEach((c, ch) => {
      expect(got[ch]!).toBeLessThan(c * 0.95); // at least 5% darker
      expect(Math.abs(got[ch]! - c * shade)).toBeLessThanOrEqual(1.5);
    });
  });

  test('multiplies the texel by the per-vertex light, interpolated across the triangle', async ({ page }) => {
    const normals: [number, number, number][] = [[0, 0, 1], [0.9, -0.3, 0.31], [0.95, -0.1, 0.3]]; // frontal, and two steeply turned away from the light
    const verts: Vert[] = [
      { px: [10, 8], w: 1, uv: [0.2, 0.2], normal: normals[0]! },
      { px: [70, 8], w: 1, uv: [0.8, 0.2], normal: normals[1]! },
      { px: [40, 52], w: 1, uv: [0.5, 0.8], normal: normals[2]! },
    ];
    const tris: [number, number, number][] = [[0, 1, 2]];
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, meshSpec(verts, tris, flatAtlas(16, rgb), true));
    const shades = normals.map((n) => gouraudShade(n, toLight, ambient, fullLit));
    expect(Math.max(...shades) - Math.min(...shades)).toBeGreaterThan(0.1); // the vertex lights really differ
    let checked = 0;
    for (let j = 0; j < LOW_H; j += 3) {
      for (let i = 0; i < LOW_W; i += 3) {
        const hit = locate(verts, tris, i, j, false);
        if (hit.tri < 0 || hit.ambiguous) continue;
        const shade = hit.bary[0] * shades[0]! + hit.bary[1] * shades[1]! + hit.bary[2] * shades[2]!; // w equal: linear
        const got = cellRgb(f, i, j);
        rgb.forEach((c, ch) => expect(Math.abs(got[ch]! - Math.min(255, c * shade)), `cell ${i},${j} ch ${ch}`).toBeLessThanOrEqual(2));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(80);
  });

  test('lighting off ignores the normals', async ({ page }) => {
    const verts: Vert[] = [
      { px: [10, 8], w: 1, uv: [0.2, 0.2], normal: [1, 0, 0] },
      { px: [70, 8], w: 1, uv: [0.8, 0.2], normal: [1, 0, 0] },
      { px: [40, 52], w: 1, uv: [0.5, 0.8], normal: [1, 0, 0] },
    ];
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, meshSpec(verts, [[0, 1, 2]], flatAtlas(16, rgb), false));
    expect(cellRgb(f, 40, 20)).toEqual(rgb);
  });
});

test.describe('(f) flat shading', () => {
  const { toLight, ambient, fullLit } = DEFAULT_LIGHT;
  const rgb: [number, number, number] = [200, 160, 120];
  // Tilted into the screen: left corner at w = 3, right corner at w = 12, top corner nearby at 1.5 (about 59 degrees, facing
  // right and down, away from the upper-left light).
  // The vertex normals say "facing the camera" everywhere, so only the geometry can make it darker.
  const verts: Vert[] = [
    { px: [10, 8], w: 3, uv: [0.2, 0.2], normal: [0, 0, 1] },
    { px: [70, 8], w: 12, uv: [0.8, 0.2], normal: [0, 0, 1] },
    { px: [40, 52], w: 1.5, uv: [0.5, 0.8], normal: [0, 0, 1] },
  ];
  const tris: [number, number, number][] = [[0, 1, 2]];
  const inside = [[30, 15], [40, 20], [50, 14], [40, 30], [35, 25], [45, 18]] as const;

  test('a triangle tilted about 60 degrees comes out darker, uniformly, by the reference amount (normals from the geometry)', async ({ page }) => {
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, meshSpec(verts, tris, flatAtlas(16, rgb), true, true));
    const view = await page.evaluate(() => window.__ps1mesh!.view);
    const n = faceNormal(view[0]!, view[1]!, view[2]!);
    const tiltDeg = (Math.acos(n[2]) * 180) / Math.PI;
    expect(tiltDeg).toBeGreaterThan(55);
    expect(tiltDeg).toBeLessThan(65);
    const shade = flatShade(view[0]!, view[1]!, view[2]!, toLight, ambient, fullLit);
    expect(shade).toBeLessThan(0.95); // 10+ bytes darker on a 200 channel: far above the tolerance below
    let checked = 0;
    for (const [i, j] of inside) {
      const hit = locate(verts, tris, i, j, false);
      if (hit.tri < 0 || hit.ambiguous) continue;
      const got = cellRgb(f, i, j);
      rgb.forEach((c, ch) => expect(Math.abs(got[ch]! - c * shade), `cell ${i},${j} ch ${ch}`).toBeLessThanOrEqual(1.5));
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  test('the same triangle with flat shading off follows the (frontal) vertex normals: unchanged colour', async ({ page }) => {
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, meshSpec(verts, tris, flatAtlas(16, rgb), true, false));
    for (const [i, j] of inside) {
      if (locate(verts, tris, i, j, false).tri >= 0) expect(cellRgb(f, i, j)).toEqual(rgb);
    }
  });

  test('a frontal triangle keeps its colour exactly, and lighting off ignores flat shading', async ({ page }) => {
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const frontal: Vert[] = [
      { px: [10, 8], w: 4, uv: [0.2, 0.2] },
      { px: [70, 8], w: 4, uv: [0.8, 0.2] },
      { px: [40, 52], w: 4, uv: [0.5, 0.8] },
    ];
    let f = await showMesh(page, meshSpec(frontal, tris, flatAtlas(16, [200, 100, 50]), true, true));
    expect(cellRgb(f, 40, 20)).toEqual([200, 100, 50]);
    f = await showMesh(page, meshSpec(verts, tris, flatAtlas(16, [200, 100, 50]), false, true));
    expect(cellRgb(f, 40, 20)).toEqual([200, 100, 50]);
  });

  test('neighbouring triangles at different angles are each one shade (faceted), and differ from each other', async ({ page }) => {
    // A quad folded along its diagonal: the lower-left triangle faces the camera, the upper-right one is pulled towards the camera at one corner, so it faces down and right, away from the light.
    const quad: Vert[] = [
      { px: [10, 8], w: 5, uv: [0, 0], normal: [0, 0, 1] },
      { px: [70, 8], w: 5, uv: [1, 0], normal: [0, 0, 1] },
      { px: [70, 52], w: 2, uv: [1, 1], normal: [0, 0, 1] },
      { px: [10, 52], w: 5, uv: [0, 1], normal: [0, 0, 1] },
    ];
    const quadTris: [number, number, number][] = [[0, 1, 3], [1, 2, 3]];
    await openMeshPage(page, { vertexSnap: false, affine: 0 });
    const f = await showMesh(page, meshSpec(quad, quadTris, flatAtlas(16, rgb), true, true));
    const view = await page.evaluate(() => window.__ps1mesh!.view);
    const shadeOf = (t: readonly [number, number, number]) => flatShade(view[t[0]]!, view[t[1]]!, view[t[2]]!, toLight, ambient, fullLit);
    const shades = quadTris.map(shadeOf);
    expect(Math.abs(shades[0]! - shades[1]!)).toBeGreaterThan(0.05);
    const seen: number[][] = [[], []];
    for (let j = 0; j < LOW_H; j += 2) {
      for (let i = 0; i < LOW_W; i += 2) {
        const hit = locate(quad, quadTris, i, j, false);
        if (hit.tri < 0 || hit.ambiguous) continue;
        const got = cellRgb(f, i, j)[0]!;
        expect(Math.abs(got - rgb[0] * shades[hit.tri]!), `cell ${i},${j} in triangle ${hit.tri}`).toBeLessThanOrEqual(1.5);
        seen[hit.tri]!.push(got);
      }
    }
    for (const s of seen) expect(s.length).toBeGreaterThan(50);
    expect(Math.max(...seen[0]!) - Math.min(...seen[0]!)).toBeLessThanOrEqual(1);
    expect(Math.max(...seen[1]!) - Math.min(...seen[1]!)).toBeLessThanOrEqual(1);
  });
});
