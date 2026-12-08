import { describe, it, expect } from 'vitest';
import { parseConfig } from './config';
import { DEFAULT_PARTS } from './psx/parts';

describe('parseConfig', () => {
  it('defaults to the camera and the single (Retro+) look', () => {
    const c = parseConfig('');
    expect(c.source).toBe('camera');
    expect(c.pattern).toBe('animated');
    expect(c.parts).toEqual(DEFAULT_PARTS);
    expect('presetName' in c).toBe(false);
  });
  it('selects the test pattern source', () => {
    expect(parseConfig('?source=pattern').source).toBe('pattern');
    expect(parseConfig('?source=bogus').source).toBe('camera');
  });
  it('selects pattern kind and grey level', () => {
    const c = parseConfig('?source=pattern&pattern=flat&grey=128');
    expect(c.pattern).toBe('flat');
    expect(c.grey).toBe(128);
    expect(parseConfig('?pattern=ramp').pattern).toBe('ramp');
    expect(parseConfig('?pattern=nope').pattern).toBe('animated');
    expect(parseConfig('?grey=999').grey).toBe(255);
    expect(parseConfig('?grey=abc').grey).toBe(128);
  });
  it('ignores the removed ?preset= parameter', () => {
    expect(parseConfig('?preset=OFF').parts).toEqual(DEFAULT_PARTS);
    expect(parseConfig('?preset=retro').parts).toEqual(DEFAULT_PARTS);
  });
  it('allows rows and levels overrides', () => {
    const c = parseConfig('?rows=60&levels=8');
    expect(c.parts).toEqual({ ...DEFAULT_PARTS, rows: 60, colorLevels: 8 });
    expect(parseConfig('?rows=-4').parts.rows).toBe(DEFAULT_PARTS.rows);
    expect(parseConfig('?levels=abc').parts.colorLevels).toBe(DEFAULT_PARTS.colorLevels);
  });
  it('switches each part on or off with its own parameter', () => {
    const off = parseConfig('?pixelate=0&nearest=0&dither=0&colorReduce=0&vertexSnap=0&affine=0').parts;
    expect(off).toMatchObject({ pixelate: false, nearest: false, dither: false, colorReduce: false, vertexSnap: false, affine: 0 });
    // rows and levels keep their defaults, so a part can be turned back on later
    expect(off.rows).toBe(DEFAULT_PARTS.rows);
    expect(off.colorLevels).toBe(DEFAULT_PARTS.colorLevels);
    for (const key of ['pixelate', 'nearest', 'dither', 'colorReduce', 'vertexSnap'] as const) {
      expect(parseConfig(`?${key}=0`).parts[key], `${key}=0`).toBe(false);
      expect(parseConfig(`?${key}=false`).parts[key], `${key}=false`).toBe(false);
      expect(parseConfig(`?${key}=off`).parts[key], `${key}=off`).toBe(false);
      expect(parseConfig(`?${key}=1`).parts[key], `${key}=1`).toBe(true);
      expect(parseConfig(`?${key}=nonsense`).parts[key], `${key}=nonsense`).toBe(DEFAULT_PARTS[key]);
    }
  });
  it('accepts affine as a number from 0 to 1', () => {
    expect(parseConfig('?affine=0').parts.affine).toBe(0);
    expect(parseConfig('?affine=0.5').parts.affine).toBe(0.5);
    expect(parseConfig('?affine=7').parts.affine).toBe(1);
    expect(parseConfig('?affine=-1').parts.affine).toBe(0);
    expect(parseConfig('?affine=abc').parts.affine).toBe(DEFAULT_PARTS.affine);
  });
  it('selects the tracking delegate (?delegate=cpu forces the CPU path)', () => {
    expect(parseConfig('').forceCpu).toBe(false);
    expect(parseConfig('?delegate=cpu').forceCpu).toBe(true);
    expect(parseConfig('?delegate=CPU').forceCpu).toBe(true);
    expect(parseConfig('?delegate=gpu').forceCpu).toBe(false);
  });
  it('selects test pages with ?test=', () => {
    expect(parseConfig('').test).toBeNull();
    expect(parseConfig('?test=ps1mesh').test).toBe('ps1mesh');
    expect(parseConfig('?test=bogus').test).toBeNull();
  });
});
