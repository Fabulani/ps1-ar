import { videoToNdc, type VideoFit } from '../render/coverFit';
import type { Ps1Face } from './ps1Face';

/**
 * View-space reconstruction of the decimated face from MediaPipe landmarks.
 *
 * The mesh must stay glued to the face in the camera picture, so every vertex is placed on the viewing ray through the
 * picture point videoToNdc(x, y): its NDC position under the pipeline's camera is exactly where the landmark is drawn
 * in the background pass (cover-fit crop and mirror included). Only the depth along that ray is free, and it comes
 * from the landmark's relative z: depth = baseDistance + z * metresPerUnit * depthScale. That gives the mesh clip-space
 * w variation (so the affine texture warp shows, and normals lean the way the face does) without ever moving it
 * on screen.
 *
 * View space is three.js' camera space: x right, y up, the camera looks down -z (so z = -depth).
 */

/** Real face width the scale is derived from (the canonical model is about 15 cm wide). */
export const REFERENCE_FACE_WIDTH_M = 0.15;

/** Outer face-oval landmarks used to measure the face width in the picture. */
const FACE_SIDE_LEFT = 234;
const FACE_SIDE_RIGHT = 454;

/** Elements 0 and 5 of a perspective projection matrix: ndc.x = p00 * x / depth, ndc.y = p11 * y / depth. */
export interface ProjectionTerms {
  p00: number;
  p11: number;
}

/** Read the projection terms from a camera's projectionMatrix (column-major `elements`). */
export function projectionTerms(m: { readonly elements: ArrayLike<number> }): ProjectionTerms {
  return { p00: m.elements[0]!, p11: m.elements[5]! };
}

/** The view-space point at distance `depth` in front of the camera that projects to the given NDC. */
export function ndcToView(ndcX: number, ndcY: number, depth: number, proj: ProjectionTerms): [number, number, number] {
  return [(ndcX * depth) / proj.p00, (ndcY * depth) / proj.p11, -depth];
}

/** Face width as a fraction of the video width (landmark x of the two outer oval points). */
export function faceWidthNorm(landmarks: ArrayLike<number>): number {
  return Math.abs(landmarks[FACE_SIDE_RIGHT * 3]! - landmarks[FACE_SIDE_LEFT * 3]!);
}

const FALLBACK_FACE_WIDTH = 0.3;
const MIN_BASE_DISTANCE = 0.25;
const MAX_BASE_DISTANCE = 20;

/**
 * Distance (view units, i.e. metres for a 15 cm face) at which a face that fills `faceWidth` of the video width has its
 * real size under the pipeline's camera: the visible target is 2 * d / p00 wide and shows `fit.scale.x` of the video.
 */
export function baseDistance(faceWidth: number, fit: VideoFit, proj: ProjectionTerms): number {
  const w = faceWidth > 0.02 && Number.isFinite(faceWidth) ? faceWidth : FALLBACK_FACE_WIDTH;
  const d = (REFERENCE_FACE_WIDTH_M * proj.p00 * fit.scale.x) / (2 * w);
  return Math.min(MAX_BASE_DISTANCE, Math.max(MIN_BASE_DISTANCE, d));
}

/** Per-vertex view-space positions and normals of a decimated face topology (3 floats per vertex). */
export interface FaceView {
  readonly face: Ps1Face;
  positions: Float32Array;
  normals: Float32Array;
}

export function createFaceView(face: Ps1Face): FaceView {
  return {
    face,
    positions: new Float32Array(face.vertexCount * 3),
    normals: new Float32Array(face.vertexCount * 3),
  };
}

const indexOrders = new Map<string, Uint16Array>();

/**
 * Triangle indices in the order that is counter-clockwise on screen. The topology is counter-clockwise in the
 * unmirrored picture; mirroring flips x on screen, so two corners per triangle are swapped.
 */
export function faceIndices(face: Ps1Face, mirror: boolean): Uint16Array {
  const key = `${face.name}/${mirror}`;
  let idx = indexOrders.get(key);
  if (!idx) {
    idx = Uint16Array.from(face.indices);
    if (mirror) {
      for (let t = 0; t < idx.length; t += 3) {
        const b = idx[t + 1]!;
        idx[t + 1] = idx[t + 2]!;
        idx[t + 2] = b;
      }
    }
    indexOrders.set(key, idx);
  }
  return idx;
}

/**
 * Rebuild positions and normals from 478 landmarks (x, y in 0..1 of the unmirrored video, y down; z relative depth on
 * the x scale, smaller = closer). `depthScale` multiplies the depth relief (1 = real face proportions).
 */
export function updateFaceView(
  out: FaceView,
  landmarks: ArrayLike<number>,
  fit: VideoFit,
  proj: ProjectionTerms,
  depthScale: number,
): void {
  const fw = faceWidthNorm(landmarks);
  const d0 = baseDistance(fw, fit, proj);
  const metresPerUnit = REFERENCE_FACE_WIDTH_M / (fw > 0.02 && Number.isFinite(fw) ? fw : FALLBACK_FACE_WIDTH);
  const minDepth = d0 * 0.2; // keep every vertex in front of the camera however large depthScale gets
  const { landmarkIndices, vertexCount } = out.face;
  const { positions, normals } = out;

  for (let i = 0; i < vertexCount; i++) {
    const l = landmarkIndices[i]!;
    const ndc = videoToNdc(landmarks[l * 3]!, landmarks[l * 3 + 1]!, fit);
    const depth = Math.max(minDepth, d0 + landmarks[l * 3 + 2]! * metresPerUnit * depthScale);
    const p = ndcToView(ndc.x, ndc.y, depth, proj);
    positions[i * 3] = p[0];
    positions[i * 3 + 1] = p[1];
    positions[i * 3 + 2] = p[2];
  }

  // Area-weighted vertex normals from the screen-counter-clockwise triangles (they point towards the camera, +z).
  normals.fill(0);
  const idx = faceIndices(out.face, fit.mirror);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]! * 3;
    const b = idx[t + 1]! * 3;
    const c = idx[t + 2]! * 3;
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      normals[k] = normals[k]! + nx;
      normals[k + 1] = normals[k + 1]! + ny;
      normals[k + 2] = normals[k + 2]! + nz;
    }
  }
  for (let i = 0; i < vertexCount * 3; i += 3) {
    const len = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    if (len > 1e-20) {
      normals[i] = normals[i]! / len;
      normals[i + 1] = normals[i + 1]! / len;
      normals[i + 2] = normals[i + 2]! / len;
    } else {
      normals[i] = 0;
      normals[i + 1] = 0;
      normals[i + 2] = 1;
    }
  }
}
