import { describe, it, expect } from 'vitest';
import { keyAction } from './keys';

describe('keyAction', () => {
  it('maps P N D C V A to toggles, case-insensitively', () => {
    expect(keyAction('p')).toEqual({ type: 'toggle', part: 'pixelate' });
    expect(keyAction('N')).toEqual({ type: 'toggle', part: 'nearest' });
    expect(keyAction('d')).toEqual({ type: 'toggle', part: 'dither' });
    expect(keyAction('C')).toEqual({ type: 'toggle', part: 'colorReduce' });
    expect(keyAction('v')).toEqual({ type: 'toggle', part: 'vertexSnap' });
    expect(keyAction('a')).toEqual({ type: 'toggle', part: 'affine' });
  });
  it('maps M to swapping the camera and model views, case-insensitively', () => {
    expect(keyAction('m')).toEqual({ type: 'swapView' });
    expect(keyAction('M')).toEqual({ type: 'swapView' });
  });
  it('maps T to toggling the performance overlay, case-insensitively', () => {
    expect(keyAction('t')).toEqual({ type: 'togglePerf' });
    expect(keyAction('T')).toEqual({ type: 'togglePerf' });
  });
  it('ignores the number keys (no presets any more) and other keys', () => {
    for (const k of ['1', '2', '3', '4', '5', 'x', 'Enter']) expect(keyAction(k), k).toBeNull();
  });
});
