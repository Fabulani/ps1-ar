import { describe, it, expect } from 'vitest';
import { planSourceTexture } from './sourceTexture';

describe('planSourceTexture', () => {
  it('skips while no texture exists and the source has no size', () => {
    expect(planSourceTexture(0, 0, true, null)).toBe('skip');
  });
  it('keeps drawing the last texture when the size momentarily reads 0', () => {
    expect(planSourceTexture(0, 0, true, { width: 640, height: 480 })).toBe('hold');
    expect(planSourceTexture(640, 0, false, { width: 640, height: 480 })).toBe('hold');
  });
  it('creates a texture on the first valid size', () => {
    expect(planSourceTexture(640, 480, true, null)).toBe('create');
  });
  it('reuses a video texture when the size changes (rotation)', () => {
    expect(planSourceTexture(480, 640, true, { width: 640, height: 480 })).toBe('reuse');
  });
  it('recreates a canvas texture when the size changes', () => {
    expect(planSourceTexture(480, 640, false, { width: 640, height: 480 })).toBe('recreate');
  });
  it('reuses on an unchanged size', () => {
    expect(planSourceTexture(640, 480, false, { width: 640, height: 480 })).toBe('reuse');
  });
});
