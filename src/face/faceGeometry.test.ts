import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { videoToNdc, type VideoFit } from '../render/coverFit';
import { CANONICAL_FACE } from './canonicalFace';
import {
  baseDistance,
  createFaceView,
  faceIndices,
  faceWidthNorm,
  ndcToView,
  projectionTerms,
  updateFaceView,
} from './faceGeometry';
import { FACE_DETAILS, PS1_FACES } from './ps1Face';

/** A frontal face in MediaPipe landmark form: canonical positions mapped to normalised image coordinates. */
function frontalLandmarks(scale = 0.025, cx = 0.5, cy = 0.45): Float32Array {
  const lm = new Float32Array(478 * 3);
  const { positions } = CANONICAL_FACE;
  for (let i = 0; i < 468; i++) {
    lm[i * 3] = cx + positions[i * 3]! * scale; // canonical +x = image right (unmirrored video)
    lm[i * 3 + 1] = cy - positions[i * 3 + 1]! * scale; // image y points down
    lm[i * 3 + 2] = -positions[i * 3 + 2]! * scale; // smaller z = closer to the camera
  }
  return lm;
}

function camera(aspect: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(50, aspect, 0.1, 100);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

const FITS: readonly [string, VideoFit, number][] = [
  ['identity', { scale: { x: 1, y: 1 }, mirror: false }, 4 / 3],
  ['mirror', { scale: { x: 1, y: 1 }, mirror: true }, 4 / 3],
  ['portrait crop', { scale: { x: 0.5625, y: 1 }, mirror: false }, 0.75],
  ['portrait crop, mirrored (selfie)', { scale: { x: 0.5625, y: 1 }, mirror: true }, 0.75],
  ['landscape crop', { scale: { x: 1, y: 0.6 }, mirror: true }, 2.2],
];

describe('ndcToView / projectionTerms', () => {
  it('inverts the camera projection for any depth', () => {
    const cam = camera(0.75);
    const proj = projectionTerms(cam.projectionMatrix);
    for (const depth of [0.3, 1, 7.5]) {
      const [x, y, z] = ndcToView(0.4, -0.7, depth, proj);
      expect(z).toBeCloseTo(-depth, 12);
      const ndc = new THREE.Vector3(x, y, z).project(cam);
      expect(ndc.x).toBeCloseTo(0.4, 5);
      expect(ndc.y).toBeCloseTo(-0.7, 5);
    }
  });
});

describe('baseDistance', () => {
  const proj = projectionTerms(camera(0.75).projectionMatrix);
  it('is positive, finite and shrinks when the face is larger in the image', () => {
    const fit: VideoFit = { scale: { x: 0.5625, y: 1 }, mirror: true };
    const far = baseDistance(0.2, fit, proj);
    const near = baseDistance(0.4, fit, proj);
    expect(far).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(0.1); // inside the camera's near plane
    expect(far).toBeLessThan(100);
  });
  it('falls back to a sane value for a degenerate face width', () => {
    const fit: VideoFit = { scale: { x: 1, y: 1 }, mirror: false };
    for (const w of [0, NaN, -1]) {
      const d = baseDistance(w, fit, proj);
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeGreaterThan(0.1);
    }
  });
});

describe('faceWidthNorm', () => {
  it('is the image-x distance between the two outer face-oval points', () => {
    expect(faceWidthNorm(frontalLandmarks(0.025))).toBeCloseTo(2 * 7.66 * 0.025, 2);
  });
});

for (const detail of FACE_DETAILS) describe(`updateFaceView (view-space reconstruction), topology "${detail}"`, () => {
  const face = PS1_FACES[detail];
  for (const [name, fit, aspect] of FITS) {
    for (const depthScale of [0, 1, 3]) {
      it(`re-projects every vertex exactly onto videoToNdc: ${name}, depthScale ${depthScale}`, () => {
        const cam = camera(aspect);
        const proj = projectionTerms(cam.projectionMatrix);
        const lm = frontalLandmarks();
        const view = createFaceView(face);
        updateFaceView(view, lm, fit, proj, depthScale);
        expect(view.positions.length).toBe(face.vertexCount * 3);
        const v = new THREE.Vector3();
        for (let i = 0; i < face.vertexCount; i++) {
          const l = face.landmarkIndices[i]!;
          const want = videoToNdc(lm[l * 3]!, lm[l * 3 + 1]!, fit);
          v.set(view.positions[i * 3]!, view.positions[i * 3 + 1]!, view.positions[i * 3 + 2]!).project(cam);
          expect(Math.abs(v.x - want.x), `x of vertex ${i}`).toBeLessThan(1e-5);
          expect(Math.abs(v.y - want.y), `y of vertex ${i}`).toBeLessThan(1e-5);
        }
      });
    }
  }

  it('mirroring flips the picture horizontally, not the depth', () => {
    const cam = camera(0.75);
    const proj = projectionTerms(cam.projectionMatrix);
    const lm = frontalLandmarks();
    const a = createFaceView(face);
    const b = createFaceView(face);
    updateFaceView(a, lm, { scale: { x: 0.5625, y: 1 }, mirror: false }, proj, 1);
    updateFaceView(b, lm, { scale: { x: 0.5625, y: 1 }, mirror: true }, proj, 1);
    for (let i = 0; i < face.vertexCount; i++) {
      expect(b.positions[i * 3]! / b.positions[i * 3 + 2]!).toBeCloseTo(-(a.positions[i * 3]! / a.positions[i * 3 + 2]!), 5);
      expect(b.positions[i * 3 + 2]).toBeCloseTo(a.positions[i * 3 + 2]!, 6);
    }
  });

  it('gives mild but non-zero perspective: nose nearer than the rim, depth ratio well under 1.5', () => {
    const proj = projectionTerms(camera(0.75).projectionMatrix);
    const fit: VideoFit = { scale: { x: 0.5625, y: 1 }, mirror: true };
    const lm = frontalLandmarks();
    const flat = createFaceView(face);
    const view = createFaceView(face);
    updateFaceView(flat, lm, fit, proj, 0);
    updateFaceView(view, lm, fit, proj, 1);
    const depths = (v: ReturnType<typeof createFaceView>) => Array.from({ length: face.vertexCount }, (_, i) => -v.positions[i * 3 + 2]!);
    const dFlat = depths(flat);
    expect(Math.max(...dFlat) - Math.min(...dFlat)).toBeLessThan(1e-6); // depthScale 0: a flat sheet
    const d = depths(view);
    const ratio = Math.max(...d) / Math.min(...d);
    expect(ratio).toBeGreaterThan(1.02);
    expect(ratio).toBeLessThan(1.5);
    expect(Math.min(...d)).toBeGreaterThan(0.1); // in front of the near plane
    const nose = d[face.landmarkIndices.indexOf(4)]!;
    const rim = d[face.landmarkIndices.indexOf(234)]!;
    expect(nose).toBeLessThan(rim);
    // more depthScale, more spread
    const wide = createFaceView(face);
    updateFaceView(wide, lm, fit, proj, 3);
    const dw = depths(wide);
    expect(Math.max(...dw) / Math.min(...dw)).toBeGreaterThan(ratio);
  });

  it('is deterministic and reuses its buffers', () => {
    const proj = projectionTerms(camera(0.75).projectionMatrix);
    const fit: VideoFit = { scale: { x: 1, y: 1 }, mirror: false };
    const view = createFaceView(face);
    const { positions, normals } = view;
    updateFaceView(view, frontalLandmarks(), fit, proj, 1);
    const copy = Float32Array.from(view.positions);
    updateFaceView(view, frontalLandmarks(), fit, proj, 1);
    expect(view.positions).toBe(positions);
    expect(view.normals).toBe(normals);
    expect(Array.from(view.positions)).toEqual(Array.from(copy));
  });
});

for (const detail of FACE_DETAILS) describe(`vertex normals and winding, topology "${detail}"`, () => {
  const face = PS1_FACES[detail];
  for (const mirror of [false, true]) {
    it(`face the camera for a frontal face (mirror ${mirror})`, () => {
      const cam = camera(0.75);
      const proj = projectionTerms(cam.projectionMatrix);
      const fit: VideoFit = { scale: { x: 0.5625, y: 1 }, mirror };
      const view = createFaceView(face);
      updateFaceView(view, frontalLandmarks(), fit, proj, 1);
      const idx = faceIndices(face, mirror);
      expect(idx.length).toBe(face.triangleCount * 3);

      // Every triangle is counter-clockwise on screen (the front face under three's default culling).
      const ndc = new THREE.Vector3();
      const screen = (i: number): [number, number] => {
        ndc.set(view.positions[i * 3]!, view.positions[i * 3 + 1]!, view.positions[i * 3 + 2]!).project(cam);
        return [ndc.x, ndc.y];
      };
      for (let t = 0; t < face.triangleCount; t++) {
        const [a, b, c] = [screen(idx[t * 3]!), screen(idx[t * 3 + 1]!), screen(idx[t * 3 + 2]!)];
        expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), `triangle ${t}`).toBeGreaterThan(0);
      }

      // Unit normals pointing towards the viewer (+z in view space).
      let sumZ = 0;
      for (let i = 0; i < face.vertexCount; i++) {
        const [nx, ny, nz] = [view.normals[i * 3]!, view.normals[i * 3 + 1]!, view.normals[i * 3 + 2]!];
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
        expect(nz, `normal z of vertex ${i}`).toBeGreaterThan(0);
        sumZ += nz;
      }
      expect(sumZ / face.vertexCount).toBeGreaterThan(0.65); // the rim of the oval leans away, the average still faces us
      const tip = face.landmarkIndices.indexOf(4);
      expect(view.normals[tip * 3 + 2]!).toBeGreaterThan(0.85); // the nose tip faces the camera
      // The left/right of the face shade differently: normals lean outwards on screen.
      const leftCheek = face.landmarkIndices.indexOf(234);
      const rightCheek = face.landmarkIndices.indexOf(454);
      const sx = (i: number) => view.positions[i * 3]!;
      expect(Math.sign(view.normals[leftCheek * 3]!)).toBe(Math.sign(sx(leftCheek)));
      expect(Math.sign(view.normals[rightCheek * 3]!)).toBe(Math.sign(sx(rightCheek)));
    });
  }

  it('mirror swaps two corners per triangle; the unmirrored order is the topology order', () => {
    const a = faceIndices(face, false);
    const b = faceIndices(face, true);
    expect(Array.from(a)).toEqual(Array.from(face.indices));
    for (let t = 0; t < face.triangleCount; t++) {
      expect(b[t * 3]).toBe(a[t * 3]);
      expect(b[t * 3 + 1]).toBe(a[t * 3 + 2]);
      expect(b[t * 3 + 2]).toBe(a[t * 3 + 1]);
    }
  });
});
