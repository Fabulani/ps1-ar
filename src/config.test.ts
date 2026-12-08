import { describe, it, expect } from 'vitest';
import { parseConfig } from './config';
import { DEFAULT_PARTS } from './psx/parts';
import { PRESETS } from './psx/presets';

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
  it('ignores unknown ?preset= values (the old OFF / retro presets are gone)', () => {
    expect(parseConfig('?preset=OFF').parts).toEqual(DEFAULT_PARTS);
    expect(parseConfig('?preset=retro').parts).toEqual(DEFAULT_PARTS);
    expect(parseConfig('?preset=OFF').preset).toBe('custom-ps1');
  });
  it('starts from the custom-ps1 preset, and ?preset=authentic|custom picks one', () => {
    const d = parseConfig('');
    expect(d.preset).toBe('custom-ps1');
    expect(d.parts).toEqual(PRESETS['custom-ps1'].parts);
    expect(d.face).toEqual(PRESETS['custom-ps1'].face);
    const a = parseConfig('?preset=authentic');
    expect(a.preset).toBe('authentic-ps1');
    expect(a.parts).toEqual(PRESETS['authentic-ps1'].parts);
    expect(a.parts.snapRows).toBe(240);
    expect(a.face).toEqual(PRESETS['authentic-ps1'].face);
    expect(a.face.atlasSize).toBe(128);
    const c = parseConfig('?preset=custom');
    expect(c.preset).toBe('custom-ps1');
    expect(c.parts.snapRows).toBe(120);
    expect(c.face.atlasSize).toBe(256);
  });
  it('lets per-part parameters override the preset', () => {
    const a = parseConfig('?preset=authentic&snapRows=60&affine=0&vertexSnap=0&rows=120&levels=8&dither=off');
    expect(a.preset).toBe('authentic-ps1');
    expect(a.parts).toEqual({ ...PRESETS['authentic-ps1'].parts, snapRows: 60, affine: 0, vertexSnap: false, rows: 120, colorLevels: 8, dither: false });
    expect(a.face).toEqual(PRESETS['authentic-ps1'].face);
    expect(parseConfig('?snapRows=60&preset=authentic').parts.snapRows).toBe(60); // parameter order does not matter
    expect(parseConfig('?preset=authentic&snapRows=abc').parts.snapRows).toBe(240); // an unusable value leaves the preset's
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
  it('accepts snapRows, the vertex-snap grid height, clamped to 30..240', () => {
    expect(parseConfig('').parts.snapRows).toBe(120);
    expect(parseConfig('?snapRows=60').parts.snapRows).toBe(60);
    expect(parseConfig('?snapRows=240').parts.snapRows).toBe(240);
    expect(parseConfig('?snapRows=5').parts.snapRows).toBe(30);
    expect(parseConfig('?snapRows=9999').parts.snapRows).toBe(240);
    expect(parseConfig('?snapRows=abc').parts.snapRows).toBe(DEFAULT_PARTS.snapRows);
    expect(parseConfig('?snapRows=').parts.snapRows).toBe(DEFAULT_PARTS.snapRows);
    expect(parseConfig('?snapRows=60&rows=60').parts).toEqual({ ...DEFAULT_PARTS, snapRows: 60, rows: 60 });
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

describe('parseConfig: model view', () => {
  it('shows the model inset with the camera in the main view by default (camera source)', () => {
    const c = parseConfig('');
    expect(c.inset).toBe(true);
    expect(c.view).toBe('camera');
  });
  it('keeps the test-pattern pages inset-free unless asked, so their pixels stay deterministic', () => {
    expect(parseConfig('?source=pattern').inset).toBe(false);
    expect(parseConfig('?source=pattern&inset=1').inset).toBe(true);
    expect(parseConfig('?inset=0').inset).toBe(false);
    expect(parseConfig('?inset=off').inset).toBe(false);
    expect(parseConfig('?source=pattern&inset=on').inset).toBe(true);
  });
  it('?view=model starts swapped and implies the inset', () => {
    const c = parseConfig('?source=pattern&view=model');
    expect(c.view).toBe('model');
    expect(c.inset).toBe(true);
    expect(parseConfig('?view=camera').view).toBe('camera');
    expect(parseConfig('?view=bogus').view).toBe('camera');
  });
  it('without the inset there is nothing to swap to', () => {
    const c = parseConfig('?view=model&inset=0');
    expect(c.inset).toBe(false);
    expect(c.view).toBe('camera');
  });

  describe('replay source', () => {
    it('selects the replay source with no clip override by default', () => {
      const c = parseConfig('?source=replay');
      expect(c.source).toBe('replay');
      expect(c.replay).toBeNull();
    });
    it('is tracked like the camera, so the model inset is on by default', () => {
      expect(parseConfig('?source=replay').inset).toBe(true);
    });
    it('accepts relative and same-origin clip URLs', () => {
      const origin = 'https://app.example';
      expect(parseConfig('?source=replay&replay=clips/a.webm', origin).replay).toBe('clips/a.webm');
      expect(parseConfig('?source=replay&replay=/__fixture/replay.webm', origin).replay).toBe('/__fixture/replay.webm');
      expect(parseConfig('?source=replay&replay=https://app.example/x/a.mp4', origin).replay).toBe('https://app.example/x/a.mp4');
    });
    it('rejects cross-origin, protocol-relative and non-http(s) URLs', () => {
      const origin = 'https://app.example';
      for (const bad of [
        'https://evil.example/a.webm',
        'http://app.example/a.webm',
        '//evil.example/a.webm',
        'javascript:alert(1)',
        'data:video/webm;base64,AAAA',
        'blob:https://app.example/1234',
        '',
      ]) {
        expect(parseConfig(`?source=replay&replay=${encodeURIComponent(bad)}`, origin).replay, bad).toBeNull();
      }
    });
    it('ignores ?replay= for other sources', () => {
      expect(parseConfig('?replay=a.webm', 'https://app.example').replay).toBeNull();
    });
  });
});
