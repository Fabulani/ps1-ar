/**
 * TypeScript reference for the PS1 surface maths in shaders/ps1.vert.glsl and shaders/ps1.frag.glsl. The
 * shader pixel tests (tests/e2e/ps1mesh.spec.ts) predict their expectations with these functions, so keep the two
 * implementations equivalent. Look conventions follow the author's psx-filter Godot add-on.
 */

/** Vertices at or behind this clip-space w are not snapped (the divide by w would blow up). */
export const SNAP_MIN_W = 1e-4;

/**
 * Snap one NDC coordinate to a pixel grid (the snap grid, which need not be the render size): round(ndc * size * 0.5) / (size * 0.5). NDC spans 2 units, so
 * `size` cells give size/2 grid steps per unit. Ties round up (floor(x + 0.5)), like Math.round and like the shader,
 * which avoids GLSL round()'s implementation-defined halves.
 */
export function snapNdc(ndc: number, size: number): number {
  const grid = size * 0.5;
  return Math.floor(ndc * grid + 0.5) / grid;
}

/** Snap a clip-space position's xy to a grid of `size` cells (as the vertex shader does); returns the new clip x, y (w unchanged). */
export function snapClipXY(
  clip: { x: number; y: number; w: number },
  size: { x: number; y: number },
): { x: number; y: number } {
  if (!(clip.w > SNAP_MIN_W)) return { x: clip.x, y: clip.y };
  return { x: snapNdc(clip.x / clip.w, size.x) * clip.w, y: snapNdc(clip.y / clip.w, size.y) * clip.w };
}

export type Uv = readonly [number, number];
export type Uv3 = readonly [Uv, Uv, Uv];
/** Barycentric weights of a point in a triangle, measured in SCREEN space (sum to 1). */
export type Bary = readonly [number, number, number];

/** Affine (PS1) texture mapping: UV interpolated linearly in screen space. */
export function affineUv(b: Bary, uvs: Uv3): [number, number] {
  return [b[0] * uvs[0][0] + b[1] * uvs[1][0] + b[2] * uvs[2][0], b[0] * uvs[0][1] + b[1] * uvs[1][1] + b[2] * uvs[2][1]];
}

/** Perspective-correct UV (what the GPU does for an ordinary varying); `ws` are the vertices' clip-space w. */
export function perspectiveUv(b: Bary, uvs: Uv3, ws: readonly [number, number, number]): [number, number] {
  const k0 = b[0] / ws[0];
  const k1 = b[1] / ws[1];
  const k2 = b[2] / ws[2];
  const d = k0 + k1 + k2;
  return [(k0 * uvs[0][0] + k1 * uvs[1][0] + k2 * uvs[2][0]) / d, (k0 * uvs[0][1] + k1 * uvs[1][1] + k2 * uvs[2][1]) / d];
}

/** mix(perspective, affine, amount) with amount 0..1. */
export function mixUv(perspective: Uv, affine: Uv, amount: number): [number, number] {
  return [perspective[0] + (affine[0] - perspective[0]) * amount, perspective[1] + (affine[1] - perspective[1]) * amount];
}

/** Clamp UVs half a texel inside [0, 1] so atlas lookups never reach across the border. */
export function clampUvToHalfTexel(uv: Uv, size: number): [number, number] {
  const h = 0.5 / size;
  return [Math.min(1 - h, Math.max(h, uv[0])), Math.min(1 - h, Math.max(h, uv[1]))];
}

/** The texel a nearest lookup of `uv` returns in a size x size atlas (v = 0 is the bottom row). */
export function atlasTexel(uv: Uv, size: number): [number, number] {
  const c = clampUvToHalfTexel(uv, size);
  const t = (v: number) => Math.min(size - 1, Math.max(0, Math.floor(v * size)));
  return [t(c[0]), t(c[1])];
}

/**
 * Normalised light term (Gouraud per vertex, or flat per face): the Lambert term n . l divided by what a surface facing
 * the camera gets (l.z, as the camera looks down -z in view space) and by `fullLit`, clamped to 1, then mixed from the
 * floor up to 1: floor + (1 - floor) * min(max(n . l, 0) / (l.z * fullLit), 1). A surface facing the camera is exactly 1
 * (so the lit face is never darker than the picture around it), as is everything within the plateau `fullLit` (1 = no
 * plateau); only surfaces turned further away from the light get darker, down to `floor`.
 * `normal` need not be normalised; `toLight` is the unit direction to the light in view space.
 */
export function gouraudShade(
  normal: readonly [number, number, number],
  toLight: readonly [number, number, number],
  floor: number,
  fullLit = 1,
): number {
  const len = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const d = (normal[0] * toLight[0] + normal[1] * toLight[1] + normal[2] * toLight[2]) / len;
  const t = Math.min(Math.max(d, 0) / (toLight[2] * fullLit), 1);
  return floor + (1 - floor) * t;
}

/**
 * Light of the face mesh: a headlight, straight down the view axis (toLight = (0, 0, 1) in view space), so a facet is
 * lit by how much it faces the camera and not by where it points: the baked photo already holds the real shadows (under
 * the nose, beside the nostrils), and a light from above would darken those facets a second time. The brightness floor
 * of 0.9 only dims grazing surfaces a little, and the plateau of fully lit surfaces (anything with at least half a
 * frontal surface's Lambert term, up to 60 degrees off the view axis, is untouched) leaves everything else at the
 * picture's own brightness. Mirrored by the defaults of the uniforms in Ps1Material.
 */
export const DEFAULT_LIGHT: {
  readonly toLight: readonly [number, number, number];
  readonly ambient: number;
  readonly fullLit: number;
} = { toLight: [0, 0, 1], ambient: 0.9, fullLit: 0.5 };

export type Vec3 = readonly [number, number, number];

/**
 * Unit normal of a triangle whose corners (view space) are counter-clockwise on screen: it faces the camera (+z).
 * The fragment shader gets the same vector from the screen-space derivatives of the view position (flat shading).
 */
export function faceNormal(p0: Vec3, p1: Vec3, p2: Vec3): [number, number, number] {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/** Flat light term of a triangle: the normalised light (see gouraudShade) of its face normal. */
export function flatShade(p0: Vec3, p1: Vec3, p2: Vec3, toLight: Vec3, floor: number, fullLit = 1): number {
  return gouraudShade(faceNormal(p0, p1, p2), toLight, floor, fullLit);
}
