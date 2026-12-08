import { describe, it, expect } from 'vitest';
import { coverFit, videoToNdc, type VideoFit } from './coverFit';

describe('coverFit', () => {
  it('is identity when aspects match', () => {
    expect(coverFit(16 / 9, 16 / 9)).toEqual({ x: 1, y: 1 });
  });
  it('crops the sides of a wide source on a tall screen', () => {
    const s = coverFit(16 / 9, 9 / 16);
    expect(s.y).toBe(1);
    expect(s.x).toBeCloseTo(81 / 256);
  });
  it('crops top and bottom of a tall source on a wide screen', () => {
    const s = coverFit(9 / 16, 16 / 9);
    expect(s.x).toBe(1);
    expect(s.y).toBeCloseTo(81 / 256);
  });
  it('never scales above 1 (the image always covers the screen)', () => {
    for (const [a, b] of [[1, 2], [2, 1], [0.3, 3], [4, 0.2]] as const) {
      const s = coverFit(a, b);
      expect(s.x).toBeLessThanOrEqual(1);
      expect(s.y).toBeLessThanOrEqual(1);
      expect(Math.max(s.x, s.y)).toBe(1);
    }
  });
  it('falls back to identity for degenerate aspects', () => {
    expect(coverFit(0, 1)).toEqual({ x: 1, y: 1 });
    expect(coverFit(1, NaN)).toEqual({ x: 1, y: 1 });
  });
});

describe('videoToNdc', () => {
  const identity: VideoFit = { scale: { x: 1, y: 1 }, mirror: false };
  it('maps the corners and centre of an uncropped, unmirrored frame', () => {
    expect(videoToNdc(0, 0, identity)).toEqual({ x: -1, y: 1 }); // top-left of the video = top-left NDC
    expect(videoToNdc(1, 1, identity)).toEqual({ x: 1, y: -1 });
    expect(videoToNdc(0.5, 0.5, identity)).toEqual({ x: 0, y: 0 });
  });
  it('flips x when mirrored (selfie view)', () => {
    const m: VideoFit = { ...identity, mirror: true };
    expect(videoToNdc(0, 0, m)).toEqual({ x: 1, y: 1 });
    expect(videoToNdc(0.25, 0.5, m).x).toBeCloseTo(0.5);
  });
  it('pushes cropped-out coordinates outside [-1, 1]', () => {
    const fit: VideoFit = { scale: coverFit(16 / 9, 9 / 16), mirror: false };
    expect(videoToNdc(0, 0.5, fit).x).toBeLessThan(-1);
    expect(videoToNdc(0.5, 0.5, fit).x).toBeCloseTo(0);
    // The visible band [0.5 -/+ scale/2] lands exactly on the screen edges.
    expect(videoToNdc(0.5 - fit.scale.x / 2, 0, fit).x).toBeCloseTo(-1);
    expect(videoToNdc(0.5 + fit.scale.x / 2, 0, fit).x).toBeCloseTo(1);
  });
  it('is the inverse of the background shader mapping', () => {
    const fit: VideoFit = { scale: { x: 0.6, y: 0.8 }, mirror: true };
    for (const [u, v] of [[0.3, 0.4], [0.7, 0.9], [0.5, 0.1]] as const) {
      const { x, y } = videoToNdc(u, v, fit);
      // fullscreen.vert.glsl: uv = (p * 0.5 + 0.5 - 0.5) * scale + 0.5, then mirror x; texture v is flipped vs. video v.
      let tu = x * 0.5 * fit.scale.x + 0.5;
      const tv = y * 0.5 * fit.scale.y + 0.5;
      if (fit.mirror) tu = 1 - tu;
      expect(tu).toBeCloseTo(u);
      expect(1 - tv).toBeCloseTo(v);
    }
  });
});
