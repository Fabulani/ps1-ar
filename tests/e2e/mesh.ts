import type { Page } from '@playwright/test';
import '../../src/debug';
import type { MeshTestSpec } from '../../src/debug';
import { snapNdc, type Bary } from '../../src/render/ps1Math';
import { grab, waitReady, type Frame } from './helpers';

/**
 * Helpers for the PS1 material pixel tests (tests/e2e/ps1mesh.spec.ts): a `?test=ps1mesh` page, a tiny CPU rasteriser
 * that predicts which low-res cell a triangle covers and its screen-space barycentrics, and pixel readback per cell.
 * Low-res pixel coordinates are continuous with the origin at the bottom-left, like NDC and the readback.
 */
export const VIEW_W = 320;
export const VIEW_H = 240;
export const FACTOR = 4;
export const LOW_W = VIEW_W / FACTOR; // 80
export const LOW_H = VIEW_H / FACTOR; // 60
export const BG = 128; // flat grey camera substitute

export type Px = readonly [number, number];

export interface Vert {
  /** Position in low-res pixels (continuous). */
  px: Px;
  /** Clip-space w, i.e. the distance in front of the camera. */
  w: number;
  uv: Px;
  normal?: [number, number, number];
}

export async function openMeshPage(page: Page, parts: Record<string, unknown> = {}): Promise<void> {
  await page.goto('./?test=ps1mesh&source=pattern&pattern=flat&grey=128&rows=60');
  await waitReady(page);
  // No dither / quantising, nearest upscale: the output is the low-res target byte for byte.
  // snapRows defaults to the render height here (the snap grid = the low-res pixel grid); tests of a separate snap grid override it.
  await page.evaluate(
    (p) => window.__ps1!.setParts({ nearest: true, dither: false, colorReduce: false, colorLevels: 256, snapRows: 60, ...p }),
    parts,
  );
  const dbg = await page.evaluate(() => ({ f: window.__ps1!.factor, l: window.__ps1!.lowRes }));
  if (dbg.f !== FACTOR || dbg.l[0] !== LOW_W || dbg.l[1] !== LOW_H) throw new Error(`unexpected low-res setup ${JSON.stringify(dbg)}`);
}

export const toNdc = (p: Px): [number, number] => [(p[0] / LOW_W) * 2 - 1, (p[1] / LOW_H) * 2 - 1];

export function meshSpec(
  verts: readonly Vert[],
  triangles: [number, number, number][],
  atlas: { size: number; rgba: number[] },
  lighting = false,
  flat = false,
): MeshTestSpec {
  return {
    vertices: verts.map((v) => ({ ndc: toNdc(v.px), w: v.w, uv: [v.uv[0], v.uv[1]], ...(v.normal ? { normal: v.normal } : {}) })),
    triangles,
    atlasSize: atlas.size,
    atlasRgba: atlas.rgba,
    lighting,
    flat,
  };
}

export async function showMesh(page: Page, spec: MeshTestSpec): Promise<Frame> {
  await page.evaluate((s) => window.__ps1mesh!.show(s), spec);
  return grab(page);
}

/** RGB of low-res cell (i, j), read from the middle of its factor x factor block of canvas pixels. */
export function cellRgb(f: Frame, i: number, j: number): [number, number, number] {
  const x = i * FACTOR + (FACTOR >> 1);
  const y = j * FACTOR + (FACTOR >> 1);
  return [f.at(x, y, 0), f.at(x, y, 1), f.at(x, y, 2)];
}

/** Atlas filled with one colour. */
export function flatAtlas(size: number, rgb: readonly [number, number, number]): { size: number; rgba: number[] } {
  const rgba: number[] = [];
  for (let i = 0; i < size * size; i++) rgba.push(rgb[0], rgb[1], rgb[2], 255);
  return { size, rgba };
}

/** Atlas whose texel (tx, ty) has R = tx * step, G = ty * step, B = 100: the colour reveals which texel was sampled. */
export function gradientAtlas(size: number, step: number): { size: number; rgba: number[] } {
  const rgba: number[] = [];
  for (let ty = 0; ty < size; ty++) for (let tx = 0; tx < size; tx++) rgba.push(tx * step, ty * step, 100, 255);
  return { size, rgba };
}

export interface Hit {
  /** Index of the triangle that surely covers the cell centre, or -1. */
  tri: number;
  /** Screen-space barycentrics of the cell centre in that triangle. */
  bary: Bary;
  /** The centre is within `margin` px of some triangle edge: GPU and prediction may legitimately disagree, skip it. */
  ambiguous: boolean;
}

/** The vertex-snap grid in cells: `true` snaps to the low-res pixel grid; or give a grid size of its own. */
export type SnapGrid = boolean | { readonly w: number; readonly h: number };

/** Snap grid of `snapRows` rows at the low-res aspect (what Ps1Material derives from the snapRows part). */
export const snapGridOf = (snapRows: number): { w: number; h: number } => ({ w: Math.ceil((LOW_W * snapRows) / LOW_H), h: snapRows });

/** Which triangle covers the centre of cell (i, j), as drawn after the optional vertex snap (on the given grid). */
export function locate(
  verts: readonly Vert[],
  triangles: readonly (readonly [number, number, number])[],
  i: number,
  j: number,
  snap: SnapGrid,
  margin = 0.06,
): Hit {
  const c: Px = [i + 0.5, j + 0.5];
  const screen = (v: Vert): Px => {
    const [nx, ny] = toNdc(v.px);
    if (!snap) return v.px;
    const grid = snap === true ? { w: LOW_W, h: LOW_H } : snap;
    return [((snapNdc(nx, grid.w) + 1) / 2) * LOW_W, ((snapNdc(ny, grid.h) + 1) / 2) * LOW_H];
  };
  let hit: Hit = { tri: -1, bary: [0, 0, 0], ambiguous: false };
  triangles.forEach((t, k) => {
    const [a, b, d] = [screen(verts[t[0]]!), screen(verts[t[1]]!), screen(verts[t[2]]!)];
    const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    if (Math.abs(area) < 1e-9) return;
    const wa = ((b[0] - c[0]) * (d[1] - c[1]) - (b[1] - c[1]) * (d[0] - c[0])) / area;
    const wb = ((d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0])) / area;
    const wc = 1 - wa - wb;
    const lens = [Math.hypot(b[0] - d[0], b[1] - d[1]), Math.hypot(d[0] - a[0], d[1] - a[1]), Math.hypot(a[0] - b[0], a[1] - b[1])];
    // signed distance (px) from the centre to each edge, positive inside; the smallest says how surely it is inside
    const inner = Math.min(...[wa, wb, wc].map((w, m) => (w * Math.abs(area)) / lens[m]!));
    if (inner > margin) hit = { tri: k, bary: [wa, wb, wc], ambiguous: false };
    else if (inner > -margin) hit = { ...hit, ambiguous: true };
  });
  return hit.tri >= 0 ? { ...hit, ambiguous: false } : hit;
}
