import { SNAP_ROWS_MAX, SNAP_ROWS_MIN, type PsxParts } from './psx/parts';
import { DEFAULT_PRESET, PRESETS, presetFromParam, type PresetFace, type PresetName } from './psx/presets';

export type SourceKind = 'camera' | 'pattern';
export type PatternKind = 'animated' | 'flat' | 'ramp';
/** Test-only pages: `?test=ps1mesh` renders known meshes through the PS1 material, without a camera. */
export type TestPage = 'ps1mesh';

export interface AppConfig {
  source: SourceKind;
  /** Test pattern flavour (only with source=pattern): animated demo, uniform grey, or static colour ramp. */
  pattern: PatternKind;
  /** Grey level 0..255 for pattern=flat. */
  grey: number;
  /** Look preset the app starts from (?preset=authentic|custom); the per-part parameters override its parts. */
  preset: PresetName;
  parts: PsxParts;
  /** The preset's face options (atlas size, detail, lighting, flat shading, posterise). */
  face: PresetFace;
  /** ?delegate=cpu: run face tracking on the CPU delegate only (skips the GPU attempt). */
  forceCpu: boolean;
  test: TestPage | null;
}

const PATTERNS: readonly PatternKind[] = ['animated', 'flat', 'ramp'];
const TEST_PAGES: readonly TestPage[] = ['ps1mesh'];

const BOOLEAN_PARAMS = ['pixelate', 'nearest', 'dither', 'colorReduce', 'vertexSnap'] as const;

/** 1 / true / on and 0 / false / off (case-insensitive); anything else is undecided. */
function flag(raw: string | null): boolean | null {
  switch ((raw ?? '').toLowerCase()) {
    case '1':
    case 'true':
    case 'on':
      return true;
    case '0':
    case 'false':
    case 'off':
      return false;
    default:
      return null;
  }
}

function positiveInt(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * URL parameters: ?source=camera|pattern, ?preset=authentic|custom (the starting look, default custom; the per-part
 * parameters below override it), ?pattern=animated|flat|ramp, ?grey=0..255,
 * the look parts ?pixelate, ?nearest, ?dither, ?colorReduce, ?vertexSnap (1/0, true/false, on/off), ?affine=0..1,
 * ?rows=N, ?snapRows=30..240 (vertex-snap grid height), ?levels=N (all override the preset's value), ?delegate=cpu, ?test=ps1mesh.
 * Everything except `source` exists mainly so e2e tests get a deterministic input and look.
 */
export function parseConfig(search: string): AppConfig {
  const q = new URLSearchParams(search);
  const source: SourceKind = q.get('source') === 'pattern' ? 'pattern' : 'camera';
  const patternRaw = q.get('pattern');
  const pattern = PATTERNS.find((p) => p === patternRaw) ?? 'animated';
  const greyRaw = q.get('grey');
  const greyNum = greyRaw === null || greyRaw.trim() === '' ? NaN : Number(greyRaw);
  const grey = Number.isFinite(greyNum) ? Math.min(255, Math.max(0, Math.round(greyNum))) : 128;
  const preset = presetFromParam(q.get('preset')) ?? DEFAULT_PRESET;
  const parts: PsxParts = { ...PRESETS[preset].parts };
  for (const key of BOOLEAN_PARAMS) parts[key] = flag(q.get(key)) ?? parts[key];
  const affineRaw = q.get('affine');
  const affine = affineRaw === null || affineRaw.trim() === '' ? NaN : Number(affineRaw);
  if (Number.isFinite(affine)) parts.affine = Math.min(1, Math.max(0, affine));
  const rows = positiveInt(q.get('rows'));
  if (rows !== null) parts.rows = rows;
  const snapRows = positiveInt(q.get('snapRows'));
  if (snapRows !== null) parts.snapRows = Math.min(SNAP_ROWS_MAX, Math.max(SNAP_ROWS_MIN, snapRows));
  const levels = positiveInt(q.get('levels'));
  if (levels !== null) parts.colorLevels = levels;
  const forceCpu = (q.get('delegate') ?? '').toLowerCase() === 'cpu';
  const test = TEST_PAGES.find((t) => t === q.get('test')) ?? null;
  return { source, pattern, grey, preset, parts, face: { ...PRESETS[preset].face }, forceCpu, test };
}
