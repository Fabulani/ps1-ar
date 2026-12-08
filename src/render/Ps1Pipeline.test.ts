import { describe, it, expect } from 'vitest';
import type * as THREE from 'three';
import { PRESETS } from '../psx/parts';
import type { FrameSource } from '../input/FrameSource';
import { Ps1Pipeline } from './Ps1Pipeline';

const fakeRenderer = {
  getDrawingBufferSize: (v: THREE.Vector2) => v.set(320, 240),
} as unknown as THREE.WebGLRenderer;

function fakeSource(): FrameSource & { disposed: number } {
  const s = {
    kind: 'pattern' as const,
    element: {} as HTMLCanvasElement,
    width: 640,
    height: 480,
    facing: 'none' as const,
    mirror: false,
    dynamic: false,
    disposed: 0,
    update: () => {},
    dispose() {
      s.disposed++;
    },
  };
  return s;
}

describe('Ps1Pipeline source ownership', () => {
  it('setSource disposes the previous source, not the new one', () => {
    const a = fakeSource();
    const b = fakeSource();
    const p = new Ps1Pipeline(fakeRenderer, a, PRESETS.RETRO_PLUS);
    p.setSource(b);
    expect(a.disposed).toBe(1);
    expect(b.disposed).toBe(0);
    p.setSource(b); // same source: must not be disposed
    expect(b.disposed).toBe(0);
  });
  it('dispose disposes the current source', () => {
    const a = fakeSource();
    const p = new Ps1Pipeline(fakeRenderer, a, PRESETS.RETRO_PLUS);
    p.dispose();
    expect(a.disposed).toBe(1);
  });
  it('exposes the current video fit', () => {
    const p = new Ps1Pipeline(fakeRenderer, fakeSource(), PRESETS.OFF);
    expect(p.videoFit).toEqual({ scale: { x: 1, y: 1 }, mirror: false });
  });
});

describe('Ps1Pipeline hooks for 3D content', () => {
  it('has no source texture before the first frame, and no beforeScene callbacks', () => {
    const p = new Ps1Pipeline(fakeRenderer, fakeSource(), PRESETS.RETRO_PLUS);
    expect(p.sourceTexture).toBeNull();
    expect(p.beforeScene).toEqual([]);
  });
});
