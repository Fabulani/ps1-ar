import { describe, it, expect } from 'vitest';
import type * as THREE from 'three';
import { DEFAULT_PARTS, type PsxParts } from '../psx/parts';
import type { FrameSource } from '../input/FrameSource';
import { Ps1Pipeline } from './Ps1Pipeline';

const ALL_OFF: PsxParts = {
  pixelate: false, rows: 240, nearest: false, dither: false,
  colorReduce: false, colorLevels: 256, vertexSnap: false, snapRows: 120, affine: 0,
};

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
    const p = new Ps1Pipeline(fakeRenderer, a, DEFAULT_PARTS);
    p.setSource(b);
    expect(a.disposed).toBe(1);
    expect(b.disposed).toBe(0);
    p.setSource(b); // same source: must not be disposed
    expect(b.disposed).toBe(0);
  });
  it('dispose disposes the current source', () => {
    const a = fakeSource();
    const p = new Ps1Pipeline(fakeRenderer, a, DEFAULT_PARTS);
    p.dispose();
    expect(a.disposed).toBe(1);
  });
  it('exposes the current video fit', () => {
    const p = new Ps1Pipeline(fakeRenderer, fakeSource(), ALL_OFF);
    expect(p.videoFit).toEqual({ scale: { x: 1, y: 1 }, mirror: false });
  });
});

describe('Ps1Pipeline hooks for 3D content', () => {
  it('has no source texture before the first frame, and no beforeScene callbacks', () => {
    const p = new Ps1Pipeline(fakeRenderer, fakeSource(), DEFAULT_PARTS);
    expect(p.sourceTexture).toBeNull();
    expect(p.beforeScene).toEqual([]);
  });
});
