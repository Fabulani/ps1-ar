import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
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
    tracked: false,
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

/** A renderer that records what the pipeline asks of it, in order. */
function recordingRenderer() {
  const calls: string[] = [];
  const names = new Map<unknown, string>();
  const viewport = new THREE.Vector4(0, 0, 320, 240);
  const scissor = new THREE.Vector4(0, 0, 320, 240);
  let scissorTest = false;
  const renderer = {
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(320, 240),
    setRenderTarget: (t: unknown) => calls.push(t ? 'target' : 'screen'),
    setClearColor: (c: THREE.Color) => calls.push(`clearColor ${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)}`),
    clear: () => calls.push('clear'),
    clearDepth: () => calls.push('clearDepth'),
    render: (scene: unknown) => calls.push(`render ${names.get(scene) ?? (scene as THREE.Scene).name}`),
    getViewport: (v: THREE.Vector4) => v.copy(viewport),
    setViewport: (x: number | THREE.Vector4, y = 0, w = 0, h = 0) => {
      if (typeof x === 'number') viewport.set(x, y, w, h);
      else viewport.copy(x);
      calls.push(`viewport ${viewport.toArray().join(',')}`);
    },
    getScissor: (v: THREE.Vector4) => v.copy(scissor),
    setScissor: (x: number | THREE.Vector4, y = 0, w = 0, h = 0) => {
      if (typeof x === 'number') scissor.set(x, y, w, h);
      else scissor.copy(x);
      calls.push(`scissor ${scissor.toArray().join(',')}`);
    },
    getScissorTest: () => scissorTest,
    setScissorTest: (on: boolean) => {
      scissorTest = on;
      calls.push(`scissorTest ${on}`);
    },
  };
  return { renderer: renderer as unknown as THREE.WebGLRenderer, calls, names, state: () => ({ viewport: viewport.clone(), scissorTest }) };
}

const PARTS_60 = { ...DEFAULT_PARTS, rows: 60 }; // 320x240 drawing buffer: factor 4, low-res 80x60

describe('Ps1Pipeline views', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLVideoElement', class {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('without views it draws one full view: no scissor, the whole target', () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, fakeSource(), PARTS_60);
    rec.calls.length = 0;
    p.render(0);
    expect(p.lowResSize.toArray()).toEqual([80, 60]);
    expect(rec.calls).toContain('viewport 0,0,80,60');
    expect(rec.calls).not.toContain('scissorTest true');
    expect(rec.calls.filter((c) => c === 'clear')).toHaveLength(1);
    expect(rec.calls.indexOf('target')).toBeLessThan(rec.calls.indexOf('clear'));
    expect(rec.calls[rec.calls.length - 1]).toBe('render screen'); // the screen pass is last
    expect(rec.calls.indexOf('screen')).toBeGreaterThan(rec.calls.indexOf('clear'));
  });

  it('draws the views in order, each in its own viewport and scissor, and restores the renderer state', () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, fakeSource(), PARTS_60);
    const a = new THREE.Scene();
    a.name = 'A';
    const b = new THREE.Scene();
    b.name = 'B';
    const camA = new THREE.PerspectiveCamera(30, 1, 0.1, 10);
    const camB = new THREE.PerspectiveCamera(30, 1, 0.1, 10);
    const dark = new THREE.Color().setRGB(24 / 255, 24 / 255, 32 / 255, THREE.LinearSRGBColorSpace);
    p.setViews([
      { scene: a, camera: camA, rect: 'full', clear: dark },
      { scene: b, camera: camB, rect: { x: 58, y: 38, w: 19, h: 19 }, clear: dark },
    ]);
    rec.calls.length = 0;
    p.render(0);
    const i = (s: string) => rec.calls.indexOf(s);
    expect(i('render A')).toBeGreaterThan(-1);
    expect(i('render B')).toBeGreaterThan(i('render A'));
    // view B: viewport and scissor are set before its clear and its draw, the test is on
    const vp = i('viewport 58,38,19,19');
    expect(vp).toBeGreaterThan(i('render A'));
    expect(i('scissor 58,38,19,19')).toBeGreaterThan(-1);
    expect(i('scissorTest true')).toBeGreaterThan(-1);
    expect(i('scissorTest true')).toBeLessThan(i('render B'));
    expect(rec.calls.indexOf('clear', vp)).toBeLessThan(i('render B'));
    // the screen pass runs after both, on a clean state
    expect(i('screen')).toBeGreaterThan(i('render B'));
    expect(rec.state().scissorTest).toBe(false);
    expect(rec.state().viewport.toArray()).toEqual([0, 0, 320, 240]);
    expect(rec.calls.slice(i('target'), i('screen')).filter((c) => c === 'scissorTest false').length).toBeGreaterThan(0);
    // each camera's aspect matches its rect
    expect(camA.aspect).toBeCloseTo(80 / 60, 9);
    expect(camB.aspect).toBeCloseTo(1, 9);
  });

  it("a 'cover' view keeps the camera's aspect and draws into a bigger, scissored viewport", () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, fakeSource(), PARTS_60);
    p.setViews([{ scene: p.scene3d, camera: p.camera3d, rect: { x: 58, y: 38, w: 20, h: 20 }, fit: 'cover' }]);
    p.scene3d.add(new THREE.Object3D());
    rec.calls.length = 0;
    p.render(0);
    expect(rec.calls).toContain('viewport 55,38,27,20');
    expect(rec.calls).toContain('scissor 58,38,20,20');
    expect(p.camera3d.aspect).toBeCloseTo(80 / 60, 9);
  });

  it('beforeScene hooks run once per frame however many views there are', () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, fakeSource(), PARTS_60);
    let n = 0;
    p.beforeScene.push(() => n++);
    const s = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    p.setViews([
      { scene: s, camera: cam, rect: 'full' },
      { scene: s, camera: cam, rect: { x: 1, y: 1, w: 5, h: 5 } },
      { scene: s, camera: cam, rect: { x: 10, y: 10, w: 5, h: 5 } },
    ]);
    p.render(0);
    p.render(16);
    expect(n).toBe(2);
  });

  it('a hook may set the views for this very frame', () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, fakeSource(), PARTS_60);
    const s = new THREE.Scene();
    s.name = 'late';
    p.beforeScene.push(() => p.setViews([{ scene: s, camera: new THREE.PerspectiveCamera(), rect: 'full' }]));
    p.render(0);
    expect(rec.calls).toContain('render late');
  });

  it('setViews(null) goes back to the single camera view', () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, fakeSource(), PARTS_60);
    p.setViews([{ scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), rect: { x: 0, y: 0, w: 5, h: 5 } }]);
    p.setViews(null);
    rec.calls.length = 0;
    p.render(0);
    expect(rec.calls).not.toContain('scissorTest true');
  });

  it('cameraViews: the camera layers (background clear + video, then scene3d) for a rect or the full target', () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, fakeSource(), PARTS_60);
    const full = p.cameraViews('full');
    expect(full).toHaveLength(2);
    expect(full[1]!.scene).toBe(p.scene3d);
    expect(full[1]!.camera).toBe(p.camera3d);
    expect(full[0]!.clear).toBeDefined();
    const rect = { x: 1, y: 2, w: 10, h: 10 };
    const inset = p.cameraViews(rect);
    expect(inset.map((v) => v.rect)).toEqual([rect, rect]);
    expect(inset.every((v) => v.fit === 'cover')).toBe(true);
    // the inset frame
    const border = p.borderView({ x: 0, y: 0, w: 5, h: 5 }, new THREE.Color(1, 1, 1));
    expect(border.rect).toEqual({ x: 0, y: 0, w: 5, h: 5 });
    expect(border.clear).toBeDefined();
    expect(border.visible?.()).toBe(false); // clear only: nothing to draw
  });

  it('with no source frame the camera view still clears its region (the old behaviour) and draws nothing', () => {
    const rec = recordingRenderer();
    const p = new Ps1Pipeline(rec.renderer, { ...fakeSource(), width: 0, height: 0 }, PARTS_60);
    p.setViews([...p.cameraViews('full')]);
    rec.calls.length = 0;
    p.render(0);
    expect(rec.calls.filter((c) => c === 'clear')).toHaveLength(1);
    expect(rec.calls.filter((c) => c.startsWith('render ') && c !== 'render screen')).toHaveLength(0);
  });
});
