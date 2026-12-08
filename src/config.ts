import { DEFAULT_PRESET, PRESETS, PRESET_NAMES, type PresetName, type PsxParts } from './psx/parts';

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
  presetName: PresetName;
  parts: PsxParts;
  /** ?delegate=cpu: run face tracking on the CPU delegate only (skips the GPU attempt). */
  forceCpu: boolean;
  test: TestPage | null;
}

const PATTERNS: readonly PatternKind[] = ['animated', 'flat', 'ramp'];
const TEST_PAGES: readonly TestPage[] = ['ps1mesh'];

function positiveInt(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * URL parameters: ?source=camera|pattern, ?pattern=animated|flat|ramp, ?grey=0..255,
 * ?preset=DEFAULT|RETRO|RETRO_PLUS|OFF, ?rows=N, ?levels=N (the last two override the preset), ?delegate=cpu,
 * ?test=ps1mesh.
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
  const presetRaw = (q.get('preset') ?? '').toUpperCase();
  const presetName = PRESET_NAMES.find((n) => n === presetRaw) ?? DEFAULT_PRESET;
  const parts: PsxParts = { ...PRESETS[presetName] };
  const rows = positiveInt(q.get('rows'));
  if (rows !== null) parts.rows = rows;
  const levels = positiveInt(q.get('levels'));
  if (levels !== null) parts.colorLevels = levels;
  const forceCpu = (q.get('delegate') ?? '').toLowerCase() === 'cpu';
  const test = TEST_PAGES.find((t) => t === q.get('test')) ?? null;
  return { source, pattern, grey, presetName, parts, forceCpu, test };
}
