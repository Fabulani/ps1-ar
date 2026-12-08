/**
 * PSX look parts and presets.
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
  /** Snap vertices to the low-res pixel grid. */
  vertexSnap: boolean;
  /** Affine texture mapping amount, 0 (perspective-correct) .. 1 (fully affine). */
  affine: number;
}

export type PresetName = 'DEFAULT' | 'RETRO' | 'RETRO_PLUS' | 'OFF';

/** Preset order; index + 1 is the keyboard shortcut. */
export const PRESET_NAMES: readonly PresetName[] = ['DEFAULT', 'RETRO', 'RETRO_PLUS', 'OFF'];

export const PRESETS: Readonly<Record<PresetName, Readonly<PsxParts>>> = {
  DEFAULT: {
    pixelate: true, rows: 450, nearest: true, dither: true,
    colorReduce: true, colorLevels: 64, vertexSnap: false, affine: 0,
  },
  RETRO: {
    pixelate: true, rows: 448, nearest: false, dither: false,
    colorReduce: false, colorLevels: 256, vertexSnap: false, affine: 0,
  },
  RETRO_PLUS: {
    pixelate: true, rows: 240, nearest: true, dither: true,
    colorReduce: true, colorLevels: 32, vertexSnap: true, affine: 1,
  },
  OFF: {
    pixelate: false, rows: 240, nearest: false, dither: false,
    colorReduce: false, colorLevels: 256, vertexSnap: false, affine: 0,
  },
};

export const DEFAULT_PRESET: PresetName = 'RETRO_PLUS';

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
