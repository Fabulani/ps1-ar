import type { FaceOptions } from '../debug';
import { DEFAULT_PARTS, type PsxParts } from './parts';

/**
 * The two looks of the app. A preset sets every value it covers: all the look parts, and the face options that decide the
 * picture quality (detail, lighting, flat shading, posterise, atlas size). Smoothing, tracking Hz, show mesh and the depth
 * scale are not covered and keep their values. The two share everything except where noted; the lighting (a headlight with
 * a 0.9 floor, see ps1Math.ts) is the same in both.
 *
 *  - "authentic-ps1": the PS1's own numbers. Vertices snap to a one-pixel grid of 240 rows (the GTE's whole-pixel vertex
 *    coordinates at 320 x 240), with a 128 texel atlas.
 *  - "custom-ps1": our adjustments for a better experience. A coarser 120-row snap grid, so the vertex jitter is visible
 *    at all (at one pixel it hides inside the pixelation), and a 256 texel atlas, sharper up close.
 */
export type PresetName = 'authentic-ps1' | 'custom-ps1';

export const PRESET_NAMES: readonly PresetName[] = ['authentic-ps1', 'custom-ps1'];
export const DEFAULT_PRESET: PresetName = 'custom-ps1';

/** The face options a preset covers. */
export type PresetFace = Pick<FaceOptions, 'detail' | 'lighting' | 'flatShading' | 'posterise' | 'posteriseLevels' | 'atlasSize'>;

export interface Preset {
  readonly parts: Readonly<PsxParts>;
  readonly face: Readonly<PresetFace>;
}

const SHARED_FACE: Omit<PresetFace, 'atlasSize'> = {
  detail: 'low',
  lighting: true,
  flatShading: true,
  posterise: true,
  posteriseLevels: 16,
};

export const PRESETS: Readonly<Record<PresetName, Preset>> = {
  'authentic-ps1': {
    parts: { ...DEFAULT_PARTS, snapRows: 240 },
    face: { ...SHARED_FACE, atlasSize: 128 },
  },
  'custom-ps1': {
    parts: { ...DEFAULT_PARTS, snapRows: 120 },
    face: { ...SHARED_FACE, atlasSize: 256 },
  },
};

/** `?preset=authentic|custom` (case-insensitive; the full preset names work too); anything else is undecided. */
export function presetFromParam(raw: string | null): PresetName | null {
  switch ((raw ?? '').toLowerCase()) {
    case 'authentic':
    case 'authentic-ps1':
      return 'authentic-ps1';
    case 'custom':
    case 'custom-ps1':
      return 'custom-ps1';
    default:
      return null;
  }
}
