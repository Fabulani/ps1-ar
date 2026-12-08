import { describe, expect, it } from 'vitest';
import { CANONICAL_FACE } from './canonicalFace';
import { DEFAULT_HAIR_RGB, SKIN_SAMPLE_LANDMARKS, hairColour, neckColour, skinColourFromAtlas, skinSamplePoints } from './headColours';
import { planarUv } from './planarUv';

const SIZE = 64;
const SKIN = [201, 150, 124] as const;
/** The bake clears untouched texels to this neutral skin-ish grey. */
const CLEAR = [128, 115, 107] as const;

function atlas(size = SIZE, fill: readonly number[] = CLEAR): Uint8Array {
  const a = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) a.set([...fill, 255], i * 4);
  return a;
}

/** Paint the square around a texel (row 0 = bottom row, like FaceAtlas.read) with a colour. */
function paint(a: Uint8Array, size: number, cx: number, cy: number, half: number, rgb: readonly number[], alpha = 255): void {
  for (let y = cy - half; y <= cy + half; y++) {
    for (let x = cx - half; x <= cx + half; x++) {
      if (x >= 0 && y >= 0 && x < size && y < size) a.set([...rgb, alpha], (y * size + x) * 4);
    }
  }
}

function texelOf(landmark: number, size: number): [number, number] {
  const [u, v] = planarUv(CANONICAL_FACE.positions[landmark * 3]!, CANONICAL_FACE.positions[landmark * 3 + 1]!);
  return [Math.floor(u * size), Math.floor(v * size)];
}

describe('skinSamplePoints', () => {
  it('picks cheek and forehead landmarks inside the atlas, with a window of a couple of texels', () => {
    const pts = skinSamplePoints(256);
    expect(pts.length).toBe(SKIN_SAMPLE_LANDMARKS.length);
    for (const p of pts) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(256);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(256);
      expect(p.half).toBeGreaterThanOrEqual(1);
    }
    // forehead samples sit above the cheek samples (v grows upwards)
    const ys = pts.map((p) => p.y);
    expect(Math.max(...ys)).toBeGreaterThan(256 * 0.8);
    expect(Math.min(...ys)).toBeLessThan(256 * 0.6);
  });

  it('follows the planar UV of the landmarks', () => {
    const [x, y] = texelOf(SKIN_SAMPLE_LANDMARKS[0]!, 128);
    const p = skinSamplePoints(128)[0]!;
    expect(p.x).toBe(x);
    expect(p.y).toBe(y);
  });
});

describe('skinColourFromAtlas', () => {
  it('returns the skin colour of the sampled regions of a synthetic atlas, not the background', () => {
    const a = atlas();
    for (const p of skinSamplePoints(SIZE)) paint(a, SIZE, p.x, p.y, p.half, SKIN);
    expect(skinColourFromAtlas(a, SIZE)).toEqual([...SKIN]);
  });

  it('takes the per-channel median, ignoring outliers (shadows, highlights, glasses)', () => {
    const a = atlas();
    const pts = skinSamplePoints(SIZE);
    pts.forEach((p, i) => {
      if (i === 0) paint(a, SIZE, p.x, p.y, p.half, [0, 0, 0]); // a dark patch
      else if (i === 1) paint(a, SIZE, p.x, p.y, p.half, [255, 255, 255]); // a highlight
      else paint(a, SIZE, p.x, p.y, p.half, SKIN);
    });
    // a few stray texels inside a good patch as well
    const [x, y] = [pts[2]!.x, pts[2]!.y];
    a.set([0, 255, 0, 255], (y * SIZE + x) * 4);
    expect(skinColourFromAtlas(a, SIZE)).toEqual([...SKIN]);
  });

  it('averages the two middle values when the number of texels is even', () => {
    const a = atlas();
    const pts = skinSamplePoints(SIZE);
    // four patches of 100, four of 200 and one that was never baked (alpha 0): the median is halfway
    pts.forEach((p, i) => {
      if (i === pts.length - 1) paint(a, SIZE, p.x, p.y, p.half, [9, 9, 9], 0);
      else paint(a, SIZE, p.x, p.y, p.half, i % 2 === 0 ? [100, 100, 100] : [200, 200, 200]);
    });
    expect(pts.length % 2).toBe(1);
    expect(skinColourFromAtlas(a, SIZE)).toEqual([150, 150, 150]);
  });

  it('skips texels that were never baked (alpha 0)', () => {
    const a = atlas(SIZE, [0, 0, 0]);
    const pts = skinSamplePoints(SIZE);
    for (const p of pts) paint(a, SIZE, p.x, p.y, p.half, [0, 0, 0], 0);
    paint(a, SIZE, pts[3]!.x, pts[3]!.y, 0, SKIN); // a single baked texel
    expect(skinColourFromAtlas(a, SIZE)).toEqual([...SKIN]);
  });

  it('falls back to the default skin when nothing was baked', () => {
    const a = atlas(SIZE, [0, 0, 0]);
    for (let i = 3; i < a.length; i += 4) a[i] = 0;
    const c = skinColourFromAtlas(a, SIZE);
    expect(c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    expect(c).toEqual([...skinColourFromAtlas(new Uint8Array(0), SIZE)]);
  });

  it('works at the other atlas sizes', () => {
    for (const size of [64, 128, 256]) {
      const a = atlas(size);
      for (const p of skinSamplePoints(size)) paint(a, size, p.x, p.y, p.half, SKIN);
      expect(skinColourFromAtlas(a, size)).toEqual([...SKIN]);
    }
  });
});

describe('hair and neck colours', () => {
  it('has a fixed dark brown default for the hair', () => {
    expect(DEFAULT_HAIR_RGB).toEqual([60, 40, 30]);
    expect(hairColour()).toEqual([60, 40, 30]);
  });

  it('shades the neck a little darker than the skin, in range', () => {
    const n = neckColour([200, 150, 120]);
    for (let k = 0; k < 3; k++) {
      expect(n[k]!).toBeLessThan([200, 150, 120][k]!);
      expect(n[k]!).toBeGreaterThan(0.7 * [200, 150, 120][k]!);
      expect(Number.isInteger(n[k]!)).toBe(true);
    }
    expect(neckColour([255, 255, 255]).every((v) => v <= 255)).toBe(true);
  });
});
