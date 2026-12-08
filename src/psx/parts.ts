/**
 * PSX look parts.
 *
 * Look conventions follow the author's psx-filter Godot add-on: each part is an independent
 * toggle (P pixels, N nearest, D dither, C colour levels, V vertex snap, A affine).
 */
export interface PsxParts {
  /** Render the scene into a low-resolution target, then upscale. */
  pixelate: boolean;
  /** Target number of low-res rows (the screen height divided by this gives the pixel factor). */
  rows: number;
  /** Nearest-neighbour upscale of the low-res target (off = bilinear). */
  nearest: boolean;
  /** 4x4 Bayer ordered dither, indexed by low-res cell. */
  dither: boolean;
  /** Quantise colour channels to `colorLevels` levels. */
  colorReduce: boolean;
  /** Levels per channel when colorReduce is on (32 = 15-bit colour). */
  colorLevels: number;
  /** Snap vertices to the snap grid (see `snapRows`). */
  vertexSnap: boolean;
  /**
   * Vertical resolution of the snap grid, in rows (SNAP_ROWS_MIN..SNAP_ROWS_MAX). The columns follow the aspect of the
   * low-res target. Independent of `rows`: a grid coarser than the render pixels makes the snap visible as wobble.
   */
  snapRows: number;
  /** Affine texture mapping amount, 0 (perspective-correct) .. 1 (fully affine). */
  affine: number;
}

/**
 * The one look of the app ("Retro+": 240 rows, nearest upscale, dither, 32 colour levels = 15-bit colour, vertex snap
 * on a 120-row grid and fully affine texture mapping). The parts stay individually switchable so each artefact can be shown on and off.
 */
export const DEFAULT_PARTS: Readonly<PsxParts> = {
  pixelate: true, rows: 240, nearest: true, dither: true,
  colorReduce: true, colorLevels: 32, vertexSnap: true, snapRows: 120, affine: 1,
};

export const SNAP_ROWS_MIN = 30;
export const SNAP_ROWS_MAX = 240;

export const MIN_FACTOR = 1;
export const MAX_FACTOR = 10;

/** Whole number of screen pixels per low-res pixel: clamp(round(screenH / rows), 1, 10). */
export function pixelFactor(screenH: number, rows: number): number {
  const f = Math.round(screenH / rows);
  if (!Number.isFinite(f)) return MIN_FACTOR;
  return Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, f));
}

/** Low-res target size: ceil(screen / factor) per axis (never below 1). */
export function lowResSize(screenW: number, screenH: number, factor: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.ceil(screenW / factor)),
    height: Math.max(1, Math.ceil(screenH / factor)),
  };
}

/**
 * Size of the vertex-snap grid: `snapRows` rows, and ceil(lowW * snapRows / lowH) columns (the aspect of the low-res
 * target). With snapRows equal to the low-res height this is the low-res size itself.
 */
export function snapGridSize(lowW: number, lowH: number, snapRows: number): { width: number; height: number } {
  const width = Math.ceil((lowW * snapRows) / lowH);
  return {
    width: Number.isFinite(width) ? Math.max(1, width) : 1,
    height: Math.max(1, snapRows),
  };
}

/** The factor actually used for rendering: 1 when pixelate is off. */
export function effectiveFactor(parts: PsxParts, screenH: number): number {
  return parts.pixelate ? pixelFactor(screenH, parts.rows) : MIN_FACTOR;
}

export type ToggleKey = 'pixelate' | 'nearest' | 'dither' | 'colorReduce' | 'vertexSnap' | 'affine';

/** Flip one part, returning a new object. Affine flips between 0 and 1. */
export function togglePart(parts: PsxParts, key: ToggleKey): PsxParts {
  if (key === 'affine') return { ...parts, affine: parts.affine > 0 ? 0 : 1 };
  return { ...parts, [key]: !parts[key] };
}
