import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CANONICAL_FACE } from './canonicalFace';
import { HEAD_RIGID_LANDMARKS, buildShellFollow, poseRotation, shellFollowOffsets, shellTriangleMaterials, toHeadLocal } from './headGeometry';
import { PS1_HEAD, SHELL_ID_BASE, isShellId, shellVertex } from './ps1Head';

const canon = CANONICAL_FACE.positions;
const canonical = (l: number): [number, number, number] => [canon[l * 3]!, canon[l * 3 + 1]!, canon[l * 3 + 2]!];

/** Column-major 4x4 (as MediaPipe gives it) for a rotation (yaw about y, pitch about x, roll about z), scale and translation (cm). */
function poseMatrix(pitch: number, yaw: number, roll: number, scale = 1, t: [number, number, number] = [0, 0, -40]): Float32Array {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
  const e = m.elements;
  const out = Float32Array.from(e);
  for (let i = 0; i < 3; i++) for (let r = 0; r < 3; r++) out[i * 4 + r] = e[i * 4 + r]! * scale;
  out[12] = t[0];
  out[13] = t[1];
  out[14] = t[2];
  return out;
}

/**
 * What the tracker would report for a head-local face (cm) posed by `matrix`, seen by a camera whose picture is `widthCm`
 * wide at the face (orthographic): x, y normalised to the picture (y down), z on the x scale, smaller = closer.
 */
function landmarksFor(local: Float32Array, matrix: ArrayLike<number>, aspect: number, widthCm = 40): Float32Array {
  const out = new Float32Array(478 * 3);
  const heightCm = widthCm / aspect;
  for (let i = 0; i < 468; i++) {
    const x = local[i * 3]!;
    const y = local[i * 3 + 1]!;
    const z = local[i * 3 + 2]!;
    const cx = matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!;
    const cy = matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!;
    const cz = matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!;
    out[i * 3] = 0.5 + cx / widthCm;
    out[i * 3 + 1] = 0.5 - cy / heightCm;
    out[i * 3 + 2] = -cz / widthCm;
  }
  return out;
}

const neutral = (): Float32Array => Float32Array.from(canon);

function maxError(a: ArrayLike<number>, b: ArrayLike<number>, count = 468 * 3): number {
  let m = 0;
  for (let i = 0; i < count; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

describe('toHeadLocal', () => {
  it('returns the canonical face for an identity pose', () => {
    const matrix = poseMatrix(0, 0, 0);
    const out = toHeadLocal(landmarksFor(neutral(), matrix, 1), matrix, 1);
    expect(out.length).toBe(468 * 3);
    expect(maxError(out, canon)).toBeLessThan(2e-3);
  });

  it('removes a known rotation, in any aspect, at any distance and for a matrix that carries a scale', () => {
    for (const [pitch, yaw, roll] of [[0.3, 0, 0], [0, -0.6, 0], [0, 0, 0.4], [0.25, 0.5, -0.3]] as const) {
      for (const aspect of [1, 4 / 3, 0.75, 16 / 9]) {
        for (const widthCm of [25, 60]) {
          const matrix = poseMatrix(pitch, yaw, roll, 1.3, [4, -3, -55]);
          const out = toHeadLocal(landmarksFor(neutral(), matrix, aspect, widthCm), matrix, aspect);
          expect(maxError(out, canon), `pitch ${pitch} yaw ${yaw} roll ${roll} aspect ${aspect} width ${widthCm}`).toBeLessThan(5e-3);
        }
      }
    }
  });

  it('keeps an expression: a mouth that opens and a brow that rises survive the pose removal', () => {
    const local = neutral();
    const jaw = [14, 17, 152];
    for (const l of jaw) local[l * 3 + 1] = local[l * 3 + 1]! - 1.5; // lower lip, lip and chin down
    local[105 * 3 + 1] = local[105 * 3 + 1]! + 0.6; // a brow up
    const matrix = poseMatrix(0.2, 0.7, -0.1, 1, [1, 2, -45]);
    const out = toHeadLocal(landmarksFor(local, matrix, 4 / 3), matrix, 4 / 3);
    for (const l of jaw) expect(out[l * 3 + 1]! - canonical(l)[1]).toBeCloseTo(-1.5, 1);
    expect(out[105 * 3 + 1]! - canonical(105)[1]).toBeCloseTo(0.6, 1);
    // ... and the rigid part of the face did not move (the expression is not absorbed by the alignment)
    for (const l of HEAD_RIGID_LANDMARKS) expect(Math.abs(out[l * 3 + 1]! - canonical(l)[1])).toBeLessThan(0.05);
    expect(maxError(out, local)).toBeLessThan(0.05);
  });

  it('aligns the live face with the canonical frame (centre and size) even when it is a different size', () => {
    const big = neutral().map((v) => v * 1.1);
    const matrix = poseMatrix(0, 0.3, 0);
    const out = toHeadLocal(landmarksFor(big, matrix, 1), matrix, 1);
    // the rigid centroid and the overall rigid size match the canonical face, so the 10 % larger face is not shrunk away piecemeal
    const centroid = (a: ArrayLike<number>): number[] => {
      const c = [0, 0, 0];
      for (const l of HEAD_RIGID_LANDMARKS) for (let k = 0; k < 3; k++) c[k] = c[k]! + a[l * 3 + k]! / HEAD_RIGID_LANDMARKS.length;
      return c;
    };
    const cOut = centroid(out);
    const cCanon = centroid(canon);
    for (let k = 0; k < 3; k++) expect(cOut[k]!).toBeCloseTo(cCanon[k]!, 2);
    const spread = (a: ArrayLike<number>, c: number[]): number => {
      let s = 0;
      for (const l of HEAD_RIGID_LANDMARKS) for (let k = 0; k < 3; k++) s += (a[l * 3 + k]! - c[k]!) ** 2;
      return Math.sqrt(s);
    };
    expect(spread(out, cOut)).toBeCloseTo(spread(canon, cCanon), 1);
  });

  it('writes into the output buffer it is given', () => {
    const matrix = poseMatrix(0.1, 0.1, 0.1);
    const buffer = new Float32Array(468 * 3);
    const out = toHeadLocal(landmarksFor(neutral(), matrix, 1), matrix, 1, buffer);
    expect(out).toBe(buffer);
    expect(maxError(buffer, canon)).toBeLessThan(5e-3);
  });
});

describe('poseRotation', () => {
  const euler = (q: { x: number; y: number; z: number; w: number }): THREE.Euler =>
    new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ');

  it('is the identity for a frontal face, mirrored or not', () => {
    for (const mirror of [false, true]) {
      const q = poseRotation(poseMatrix(0, 0, 0), mirror);
      expect([q.x, q.y, q.z]).toEqual([0, 0, 0].map((v) => expect.closeTo(v, 6)));
      expect(q.w).toBeCloseTo(1, 6);
    }
  });

  it('turns the camera-space pose into a quaternion, ignoring translation and scale', () => {
    const q = poseRotation(poseMatrix(0.3, 0.5, -0.2, 2.5, [9, 9, -30]), false);
    const e = euler(q);
    expect(e.x).toBeCloseTo(0.3, 5);
    expect(e.y).toBeCloseTo(0.5, 5);
    expect(e.z).toBeCloseTo(-0.2, 5);
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 6);
  });

  it('flips the yaw (and roll) with mirror, and leaves the pitch alone', () => {
    const m = poseMatrix(0.3, 0.5, 0.2);
    const plain = euler(poseRotation(m, false));
    const mirrored = euler(poseRotation(m, true));
    expect(mirrored.y).toBeCloseTo(-plain.y, 6);
    expect(mirrored.z).toBeCloseTo(-plain.z, 6);
    expect(mirrored.x).toBeCloseTo(plain.x, 6);
    // pitch only: identical either way
    const nod = poseMatrix(-0.4, 0, 0);
    const a = poseRotation(nod, false);
    const b = poseRotation(nod, true);
    expect([b.x, b.y, b.z, b.w]).toEqual([a.x, a.y, a.z, a.w].map((v) => expect.closeTo(v, 6)));
  });

  it('turns the nose to the picture side the head turns to: left in the camera, right when mirrored', () => {
    // the subject turns to the camera-left (the nose, +z, moves towards -x): a negative rotation about +y
    const m = poseMatrix(0, -0.5, 0);
    const nose = (mirror: boolean): THREE.Vector3 => {
      const q = poseRotation(m, mirror);
      return new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
    };
    expect(nose(false).x).toBeLessThan(-0.3);
    expect(nose(true).x).toBeGreaterThan(0.3);
  });
});

describe('shell follow (the shell moves with the live face ring)', () => {
  const ringPositions = (): Float32Array => {
    const out = new Float32Array(PS1_HEAD.ring.length * 3);
    PS1_HEAD.ring.forEach((l, i) => out.set(canonical(l), i * 3));
    return out;
  };
  const follow = buildShellFollow(ringPositions(), PS1_HEAD.shellPositions);

  it('has one entry per shell vertex, with normalised weights and influence between 0 and 1', () => {
    expect(follow.influence.length).toBe(PS1_HEAD.shellVertexCount);
    for (let v = 0; v < PS1_HEAD.shellVertexCount; v++) {
      expect(follow.influence[v]!).toBeGreaterThanOrEqual(0);
      expect(follow.influence[v]!).toBeLessThanOrEqual(1);
      let w = 0;
      for (let k = 0; k < follow.count; k++) w += follow.weights[v * follow.count + k]!;
      expect(w).toBeCloseTo(1, 5);
      for (let k = 0; k < follow.count; k++) expect(follow.ring[v * follow.count + k]!).toBeLessThan(PS1_HEAD.ring.length);
    }
  });

  it('does not move the shell when the ring is where it was', () => {
    const out = new Float32Array(PS1_HEAD.shellPositions.length).fill(7); // stale values must be overwritten
    shellFollowOffsets(follow, ringPositions(), ringPositions(), out);
    expect(Math.max(...out.map(Math.abs))).toBe(0);
  });

  it('moves shell vertices next to the ring with it and leaves the far side of the head alone', () => {
    const live = ringPositions();
    for (let i = 0; i < live.length; i += 3) live[i + 1] = live[i + 1]! - 2; // the whole ring drops by 2 cm
    const offsets = new Float32Array(PS1_HEAD.shellPositions.length);
    shellFollowOffsets(follow, ringPositions(), live, offsets);
    let near = 0;
    let far = Infinity;
    let nearCount = 0;
    for (let v = 0; v < PS1_HEAD.shellVertexCount; v++) {
      expect(offsets[v * 3]!).toBeCloseTo(0, 6);
      expect(offsets[v * 3 + 2]!).toBeCloseTo(0, 6);
      const dy = offsets[v * 3 + 1]!;
      expect(dy).toBeLessThanOrEqual(1e-6);
      expect(dy).toBeGreaterThanOrEqual(-2 - 1e-5);
      if (follow.influence[v]! > 0.5) {
        near += dy;
        nearCount++;
      }
      if (follow.influence[v]! === 0) far = Math.min(far, Math.abs(dy));
    }
    expect(nearCount).toBeGreaterThan(5);
    expect(near / nearCount).toBeLessThan(-1);
    expect(far).toBe(0); // there are vertices no ring vertex reaches
  });
});

describe('shellTriangleMaterials (one material per shell triangle, voted by its shell vertices)', () => {
  const B = SHELL_ID_BASE;
  it('takes the majority of the shell corners; ties go to the lowest material id; face corners do not vote', () => {
    const materials = [1, 1, 0, 2, 2, 0];
    const tris = [
      B + 0, B + 1, B + 2, // hair, hair, skin  -> hair
      B + 3, B + 4, B + 2, // neck, neck, skin  -> neck
      B + 0, B + 2, 10, // hair, skin + a face corner: tie -> skin
      B + 5, 10, 20, // skin + two face corners -> skin
      B + 0, B + 3, B + 2, // hair, neck, skin: three-way tie -> skin
      B + 1, 10, 20, // hair + two face corners -> hair
    ];
    expect(Array.from(shellTriangleMaterials(tris, materials))).toEqual([1, 2, 0, 0, 0, 1]);
  });

  it('covers every triangle of the real shell with a valid material', () => {
    const m = shellTriangleMaterials(PS1_HEAD.shellIndices, PS1_HEAD.shellMaterials);
    expect(m.length).toBe(PS1_HEAD.shellTriangleCount);
    for (const v of m) expect([0, 1, 2]).toContain(v);
    expect(m.includes(1)).toBe(true);
    expect(m.includes(2)).toBe(true);
    expect(m.includes(0)).toBe(true);
    // every shell triangle has at least one shell corner, so it can vote
    for (let t = 0; t < PS1_HEAD.shellTriangleCount; t++) {
      const ids = [PS1_HEAD.shellIndices[t * 3]!, PS1_HEAD.shellIndices[t * 3 + 1]!, PS1_HEAD.shellIndices[t * 3 + 2]!];
      expect(ids.some((id) => isShellId(id) && shellVertex(id) < PS1_HEAD.shellVertexCount)).toBe(true);
    }
  });
});
