import { describe, it, expect } from 'vitest';
import { parseConfig } from './config';
import { PRESETS } from './psx/parts';

describe('parseConfig', () => {
  it('defaults to the camera and RETRO_PLUS', () => {
    const c = parseConfig('');
    expect(c.source).toBe('camera');
    expect(c.pattern).toBe('animated');
    expect(c.parts).toEqual(PRESETS.RETRO_PLUS);
    expect(c.presetName).toBe('RETRO_PLUS');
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
  it('selects a preset by name, case-insensitively', () => {
    expect(parseConfig('?preset=retro').parts).toEqual(PRESETS.RETRO);
    expect(parseConfig('?preset=OFF').presetName).toBe('OFF');
    expect(parseConfig('?preset=nope').presetName).toBe('RETRO_PLUS');
  });
  it('allows rows and levels overrides', () => {
    const c = parseConfig('?preset=RETRO_PLUS&rows=60&levels=8');
    expect(c.parts.rows).toBe(60);
    expect(c.parts.colorLevels).toBe(8);
    expect(parseConfig('?rows=-4').parts.rows).toBe(PRESETS.RETRO_PLUS.rows);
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
