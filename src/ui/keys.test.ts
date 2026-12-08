import { describe, it, expect } from 'vitest';
import { keyAction } from './keys';

describe('keyAction', () => {
  it('maps 1-4 to presets', () => {
    expect(keyAction('1')).toEqual({ type: 'preset', name: 'DEFAULT' });
    expect(keyAction('2')).toEqual({ type: 'preset', name: 'RETRO' });
    expect(keyAction('3')).toEqual({ type: 'preset', name: 'RETRO_PLUS' });
    expect(keyAction('4')).toEqual({ type: 'preset', name: 'OFF' });
  });
  it('maps P N D C V A to toggles, case-insensitively', () => {
    expect(keyAction('p')).toEqual({ type: 'toggle', part: 'pixelate' });
    expect(keyAction('N')).toEqual({ type: 'toggle', part: 'nearest' });
    expect(keyAction('d')).toEqual({ type: 'toggle', part: 'dither' });
    expect(keyAction('C')).toEqual({ type: 'toggle', part: 'colorReduce' });
    expect(keyAction('v')).toEqual({ type: 'toggle', part: 'vertexSnap' });
    expect(keyAction('a')).toEqual({ type: 'toggle', part: 'affine' });
  });
  it('ignores other keys', () => {
    expect(keyAction('5')).toBeNull();
    expect(keyAction('x')).toBeNull();
    expect(keyAction('Enter')).toBeNull();
  });
});
