import type { ToggleKey } from '../psx/parts';

export type KeyAction = { type: 'toggle'; part: ToggleKey };

const TOGGLES: Readonly<Record<string, ToggleKey>> = {
  p: 'pixelate',
  n: 'nearest',
  d: 'dither',
  c: 'colorReduce',
  v: 'vertexSnap',
  a: 'affine',
};

/** Keyboard shortcut: P N D C V A toggle the look parts. */
export function keyAction(key: string): KeyAction | null {
  const part = TOGGLES[key.toLowerCase()];
  return part ? { type: 'toggle', part } : null;
}
