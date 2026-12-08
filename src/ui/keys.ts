import { PRESET_NAMES, type PresetName, type ToggleKey } from '../psx/parts';

export type KeyAction = { type: 'preset'; name: PresetName } | { type: 'toggle'; part: ToggleKey };

const TOGGLES: Readonly<Record<string, ToggleKey>> = {
  p: 'pixelate',
  n: 'nearest',
  d: 'dither',
  c: 'colorReduce',
  v: 'vertexSnap',
  a: 'affine',
};

/** Keyboard shortcut: 1-4 select presets, P N D C V A toggle parts. */
export function keyAction(key: string): KeyAction | null {
  const index = '1234'.indexOf(key);
  if (key.length === 1 && index >= 0) {
    const name = PRESET_NAMES[index];
    return name ? { type: 'preset', name } : null;
  }
  const part = TOGGLES[key.toLowerCase()];
  return part ? { type: 'toggle', part } : null;
}
