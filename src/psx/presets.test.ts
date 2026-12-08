import { describe, expect, it } from 'vitest';
import { DEFAULT_ATLAS_SIZE } from '../face/FaceAtlas';
import { DEFAULT_POSTERISE_LEVELS } from '../face/atlasMath';
import { DEFAULT_FACE_DETAIL } from '../face/ps1Face';
import { DEFAULT_PARTS } from './parts';
import { DEFAULT_PRESET, PRESET_NAMES, PRESETS, presetFromParam } from './presets';

describe('the two presets', () => {
  it('are exactly authentic-ps1 and custom-ps1, with custom-ps1 the default (no CUSTOM entry)', () => {
    expect([...PRESET_NAMES]).toEqual(['authentic-ps1', 'custom-ps1']);
    expect(Object.keys(PRESETS).sort()).toEqual(['authentic-ps1', 'custom-ps1']);
    expect(DEFAULT_PRESET).toBe('custom-ps1');
  });

  it('share the look: pixelate, 240 rows, nearest, dither, 32 colour levels, vertex snap, affine 1', () => {
    for (const name of PRESET_NAMES) {
      expect(PRESETS[name].parts, name).toMatchObject({
        pixelate: true, rows: 240, nearest: true, dither: true, colorReduce: true, colorLevels: 32, vertexSnap: true, affine: 1,
      });
    }
  });

  it('share the face: detail low, flat shading, lighting, posterise atlas with 16 levels', () => {
    for (const name of PRESET_NAMES) {
      expect(PRESETS[name].face, name).toMatchObject({
        detail: 'low', flatShading: true, lighting: true, posterise: true, posteriseLevels: 16,
      });
    }
  });

  it('leave smoothing, tracking Hz, show mesh and depth scale alone', () => {
    for (const name of PRESET_NAMES) {
      expect(Object.keys(PRESETS[name].face).sort()).toEqual(['atlasSize', 'detail', 'flatShading', 'lighting', 'posterise', 'posteriseLevels']);
    }
  });

  it('authentic-ps1 snaps to one pixel of 240 rows (as the GTE at 320x240) and uses a 128 atlas', () => {
    expect(PRESETS['authentic-ps1'].parts.snapRows).toBe(240);
    expect(PRESETS['authentic-ps1'].face.atlasSize).toBe(128);
  });

  it('custom-ps1 snaps on a coarser 120-row grid so the jitter shows, and uses a sharper 256 atlas', () => {
    expect(PRESETS['custom-ps1'].parts.snapRows).toBe(120);
    expect(PRESETS['custom-ps1'].face.atlasSize).toBe(256);
  });

  it('differ only in snapRows and atlasSize', () => {
    const a = PRESETS['authentic-ps1'];
    const c = PRESETS['custom-ps1'];
    expect({ ...a.parts, snapRows: 0 }).toEqual({ ...c.parts, snapRows: 0 });
    expect({ ...a.face, atlasSize: 0 }).toEqual({ ...c.face, atlasSize: 0 });
  });

  it('custom-ps1 is what the app starts with: DEFAULT_PARTS, the default atlas, detail and posterise levels', () => {
    expect(PRESETS['custom-ps1'].parts).toEqual(DEFAULT_PARTS);
    expect(PRESETS['custom-ps1'].face.atlasSize).toBe(DEFAULT_ATLAS_SIZE);
    expect(PRESETS['custom-ps1'].face.detail).toBe(DEFAULT_FACE_DETAIL);
    expect(PRESETS['custom-ps1'].face.posteriseLevels).toBe(DEFAULT_POSTERISE_LEVELS);
  });

  it('keep every value in range (atlas a selectable size, snapRows 30..240)', () => {
    for (const name of PRESET_NAMES) {
      expect([64, 128, 256]).toContain(PRESETS[name].face.atlasSize);
      expect(PRESETS[name].parts.snapRows).toBeGreaterThanOrEqual(30);
      expect(PRESETS[name].parts.snapRows).toBeLessThanOrEqual(240);
    }
  });
});

describe('presetFromParam (?preset=)', () => {
  it('maps authentic and custom, case-insensitively, and the full names too', () => {
    expect(presetFromParam('authentic')).toBe('authentic-ps1');
    expect(presetFromParam('AUTHENTIC')).toBe('authentic-ps1');
    expect(presetFromParam('custom')).toBe('custom-ps1');
    expect(presetFromParam('authentic-ps1')).toBe('authentic-ps1');
    expect(presetFromParam('custom-ps1')).toBe('custom-ps1');
  });
  it('is undecided for anything else (including the old ?preset=OFF)', () => {
    for (const raw of [null, '', 'OFF', 'retro', 'nonsense']) expect(presetFromParam(raw), String(raw)).toBeNull();
  });
});
