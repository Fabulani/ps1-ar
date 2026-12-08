import type { ToggleKey } from '../psx/parts';

export type KeyAction = { type: 'toggle'; part: ToggleKey } | { type: 'swapView' } | { type: 'togglePerf' };

const TOGGLES: Readonly<Record<string, ToggleKey>> = {
  p: 'pixelate',
  n: 'nearest',
  d: 'dither',
  c: 'colorReduce',
  v: 'vertexSnap',
  a: 'affine',
};

/** Keyboard shortcuts: P N D C V A toggle the look parts, M swaps the camera and model views, T toggles the
 * performance overlay. */
export function keyAction(key: string): KeyAction | null {
  if (key.toLowerCase() === 'm') return { type: 'swapView' };
  if (key.toLowerCase() === 't') return { type: 'togglePerf' };
  const part = TOGGLES[key.toLowerCase()];
  return part ? { type: 'toggle', part } : null;
}
