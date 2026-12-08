import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Ps1Pipeline } from '../render/Ps1Pipeline';
import { CANONICAL_FACE } from './canonicalFace';
import { FaceMesh } from './FaceMesh';
import { DEFAULT_FACE_DETAIL, PS1_FACES } from './ps1Face';

/** The slice of Ps1Pipeline a FaceMesh uses, with a recording renderer (no GL). */
function fakePipeline() {
  const camera3d = new THREE.PerspectiveCamera(50, 0.75, 0.1, 100);
  camera3d.updateProjectionMatrix();
  const pipeline = {
    scene3d: new THREE.Scene(),
    camera3d,
    beforeScene: [] as Array<(r: THREE.WebGLRenderer) => void>,
    videoFit: { scale: { x: 1, y: 1 }, mirror: true },
    lowResSize: new THREE.Vector2(200, 300),
    parts: { vertexSnap: true, affine: 1 },
    sourceTexture: new THREE.Texture(),
  };
  const calls: string[] = [];
  const renderer = {
    getRenderTarget: () => null,
    getClearColor: (c: THREE.Color) => c,
    getClearAlpha: () => 1,
    setRenderTarget: () => calls.push('target'),
    setClearColor: () => {},
    clear: () => {},
    render: () => calls.push('render'),
  } as unknown as THREE.WebGLRenderer;
  const frame = () => pipeline.beforeScene.forEach((cb) => cb(renderer));
  return { pipeline: pipeline as unknown as Ps1Pipeline, frame, calls };
}

function frontalLandmarks(): Float32Array {
  const lm = new Float32Array(478 * 3);
  for (let i = 0; i < 468; i++) {
    lm[i * 3] = 0.5 + CANONICAL_FACE.positions[i * 3]! * 0.025;
    lm[i * 3 + 1] = 0.45 - CANONICAL_FACE.positions[i * 3 + 1]! * 0.025;
    lm[i * 3 + 2] = -CANONICAL_FACE.positions[i * 3 + 2]! * 0.025;
  }
  return lm;
}

/** Counts the 'dispose' events of every geometry it is asked to watch. */
function watch() {
  const disposed = new Map<THREE.BufferGeometry, number>();
  return {
    disposed,
    add(g: THREE.BufferGeometry) {
      if (disposed.has(g)) return;
      disposed.set(g, 0);
      g.addEventListener('dispose', () => disposed.set(g, disposed.get(g)! + 1));
    },
  };
}

describe('FaceMesh topology (detail)', () => {
  it('starts with the default (low) topology and its planar UVs', () => {
    const { pipeline } = fakePipeline();
    const fm = new FaceMesh(pipeline);
    const low = PS1_FACES[DEFAULT_FACE_DETAIL];
    expect(DEFAULT_FACE_DETAIL).toBe('low');
    expect(fm.face).toBe(low);
    const g = fm.mesh.geometry;
    expect(g.getAttribute('position').count).toBe(low.vertexCount);
    expect(g.getIndex()!.count).toBe(low.triangleCount * 3);
    expect(Array.from(g.getAttribute('uv').array)).toEqual(Array.from(low.uvs));
    expect(fm.atlas.face).toBe(low);
    fm.dispose();
  });

  it('switching detail rebuilds the geometry and disposes the old GPU buffers exactly once', () => {
    const { pipeline } = fakePipeline();
    const fm = new FaceMesh(pipeline);
    const w = watch();
    const oldMesh = fm.mesh.geometry;
    const oldBake = fm.atlas.bakeGeometry;
    w.add(oldMesh);
    w.add(oldBake);
    fm.setDetail('mid');
    expect(w.disposed.get(oldMesh)).toBe(1);
    expect(w.disposed.get(oldBake)).toBe(1);
    expect(fm.face).toBe(PS1_FACES.mid);
    expect(fm.mesh.geometry).not.toBe(oldMesh);
    expect(fm.mesh.geometry.getAttribute('position').count).toBe(PS1_FACES.mid.vertexCount);
    expect(fm.mesh.geometry.getIndex()!.count).toBe(PS1_FACES.mid.triangleCount * 3);
    expect(Array.from(fm.mesh.geometry.getAttribute('uv').array)).toEqual(Array.from(PS1_FACES.mid.uvs));
    expect(fm.atlas.bakeGeometry.getAttribute('position').count).toBe(PS1_FACES.mid.vertexCount);
    expect(fm.atlas.bakeGeometry.getAttribute('aVideoUv').count).toBe(PS1_FACES.mid.vertexCount);
    expect(w.disposed.get(fm.mesh.geometry) ?? 0).toBe(0);
    fm.dispose();
  });

  it('keeps the atlas texture (no new render target) and ignores a switch to the current detail', () => {
    const { pipeline } = fakePipeline();
    const fm = new FaceMesh(pipeline);
    const texture = fm.atlas.texture;
    const geometry = fm.mesh.geometry;
    const w = watch();
    w.add(geometry);
    fm.setDetail('low');
    expect(w.disposed.get(geometry)).toBe(0);
    expect(fm.mesh.geometry).toBe(geometry);
    fm.setDetail('mid');
    expect(fm.atlas.texture).toBe(texture);
    fm.dispose();
  });

  it('leaks nothing over many switches: every replaced geometry is disposed once, only the current one is live', () => {
    const { pipeline } = fakePipeline();
    const fm = new FaceMesh(pipeline);
    const w = watch();
    w.add(fm.mesh.geometry);
    w.add(fm.atlas.bakeGeometry);
    for (let i = 0; i < 20; i++) {
      fm.setDetail(i % 2 === 0 ? 'mid' : 'low');
      w.add(fm.mesh.geometry);
      w.add(fm.atlas.bakeGeometry);
    }
    const live = new Set([fm.mesh.geometry, fm.atlas.bakeGeometry]);
    expect(w.disposed.size).toBe(2 * 21);
    for (const [g, n] of w.disposed) expect(n, live.has(g) ? 'live geometry' : 'replaced geometry').toBe(live.has(g) ? 0 : 1);
    fm.dispose();
    for (const g of live) expect(w.disposed.get(g)).toBe(1);
  });

  it('re-bakes from the current face right away after a detail, posterise or atlas size change', () => {
    const { pipeline, frame, calls } = fakePipeline();
    const fm = new FaceMesh(pipeline);
    fm.update(frontalLandmarks());
    frame();
    expect(fm.bakes).toBe(1);
    expect(fm.visible).toBe(true);
    const renders = () => calls.filter((c) => c === 'render').length;
    const before = renders();
    fm.setDetail('mid');
    frame();
    expect(renders()).toBe(before + 1);
    fm.setPosterise(true, 8);
    frame();
    expect(renders()).toBe(before + 2);
    fm.setAtlasSize(256);
    frame();
    expect(renders()).toBe(before + 3);
    frame(); // nothing changed: no bake
    expect(renders()).toBe(before + 3);
    expect(fm.visible).toBe(true);
    fm.dispose();
  });
});

describe('FaceMesh look switches', () => {
  it('flat shading and posterise reach the material / the bake uniforms', () => {
    const { pipeline } = fakePipeline();
    const fm = new FaceMesh(pipeline);
    const material = fm.mesh.material as THREE.RawShaderMaterial;
    fm.setFlatShading(true);
    expect(material.uniforms.uFlat!.value).toBe(1);
    fm.setFlatShading(false);
    expect(material.uniforms.uFlat!.value).toBe(0);
    expect(fm.atlas.levels).toBe(256); // posterise is off until asked for
    fm.setPosterise(true, 16);
    expect(fm.atlas.levels).toBe(16);
    fm.setPosterise(true, 4);
    expect(fm.atlas.levels).toBe(4);
    fm.setPosterise(false, 4);
    expect(fm.atlas.levels).toBe(256);
    fm.dispose();
  });
});
