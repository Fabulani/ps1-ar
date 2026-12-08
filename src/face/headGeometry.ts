import { CANONICAL_FACE } from './canonicalFace';
import { isShellId, shellVertex } from './ps1Head';

/**
 * Pure geometry of the live head model (no three.js): from one tracking result to head-local face points, the pose
 * rotation and how the static shell follows the moving face boundary.
 *
 * HEAD-LOCAL SPACE is MediaPipe's canonical face space (cm, +y up, +z towards the viewer, x right in the camera picture),
 * with the pose removed but the expression kept. It is computed as follows:
 *  1. The landmarks are image-space (x, y in 0..1 of the video, y down; z on the x scale, smaller = closer). They are turned
 *     into camera-like axes (x right, y up, z towards the viewer) in units of the picture width:
 *     P = (x, -y / aspect, -z), where aspect = video width / height.
 *  2. The facial transformation matrix (canonical to camera space, column-major, MediaPipe's own rigid fit of the canonical
 *     face to the same landmarks) supplies the head rotation R. Its translation is not needed, and its scale is divided out.
 *  3. The head-local points are Q = R^T (P - centroid(P)) / s + centroid(canonical), with the centroids taken over the
 *     stiff landmarks (HEAD_RIGID_LANDMARKS: forehead, temples, eye corners, nose bridge, which do not move with the jaw or
 *     the brows) and s the ratio of the stiff landmarks' spreads (live, in picture-width units, over canonical, in cm). That
 *     gives the live face the canonical centre, size and orientation, so it lines up with the shell, whatever the camera
 *     distance or the video aspect, while an open mouth, raised brows or a wider jaw stay visible as offsets from canonical.
 *  The alternative (inverting the 4x4 matrix itself on image-space points) would need the camera intrinsics, which the
 *  tracking result does not carry; the similarity above needs only the rotation and the video aspect.
 */

/** Landmarks that hold still when the face moves: used to centre and scale the live face onto the canonical one. */
export const HEAD_RIGID_LANDMARKS: readonly number[] = [
  10, 109, 67, 338, 297, 21, 54, 251, 284, 162, 389, 127, 356, 234, 454, 33, 133, 362, 263, 168, 6, 197, 195, 4,
];

const FACE_POINTS = 468;
const canon = CANONICAL_FACE.positions;

const canonicalCentroid: readonly [number, number, number] = (() => {
  const c = [0, 0, 0];
  for (const l of HEAD_RIGID_LANDMARKS) for (let k = 0; k < 3; k++) c[k] = c[k]! + canon[l * 3 + k]! / HEAD_RIGID_LANDMARKS.length;
  return [c[0]!, c[1]!, c[2]!];
})();

const canonicalSpread: number = (() => {
  let s = 0;
  for (const l of HEAD_RIGID_LANDMARKS) for (let k = 0; k < 3; k++) s += (canon[l * 3 + k]! - canonicalCentroid[k]!) ** 2;
  return Math.sqrt(s);
})();

/** Row-major 3x3 rotation: [r00, r01, r02, r10, ...] with the columns being the head's x, y and z axes in camera space. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** The rotation part of a column-major 4x4 pose matrix: scale divided out, re-orthonormalised (Gram-Schmidt). */
export function rotationFromMatrix(m: ArrayLike<number>): Mat3 {
  let ax = m[0]!, ay = m[1]!, az = m[2]!;
  let bx = m[4]!, by = m[5]!, bz = m[6]!;
  const la = Math.hypot(ax, ay, az) || 1;
  ax /= la; ay /= la; az /= la;
  const d = ax * bx + ay * by + az * bz;
  bx -= d * ax; by -= d * ay; bz -= d * az;
  const lb = Math.hypot(bx, by, bz) || 1;
  bx /= lb; by /= lb; bz /= lb;
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  return [ax, bx, cx, ay, by, cy, az, bz, cz];
}

/**
 * Landmarks to head-local canonical-like points (cm), 3 floats for each of the 468 face landmarks. `aspect` is the video's
 * width / height, `matrix` the tracker's column-major face transform. See the file comment for the method.
 */
export function toHeadLocal(
  landmarks: ArrayLike<number>,
  matrix: ArrayLike<number>,
  aspect = 1,
  out: Float32Array = new Float32Array(FACE_POINTS * 3),
): Float32Array {
  const R = rotationFromMatrix(matrix);
  const inv = Number.isFinite(aspect) && aspect > 0 ? 1 / aspect : 1;

  // Centroid and spread of the stiff landmarks in picture units.
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const l of HEAD_RIGID_LANDMARKS) {
    cx += landmarks[l * 3]! / HEAD_RIGID_LANDMARKS.length;
    cy -= (landmarks[l * 3 + 1]! * inv) / HEAD_RIGID_LANDMARKS.length;
    cz -= landmarks[l * 3 + 2]! / HEAD_RIGID_LANDMARKS.length;
  }
  let spread = 0;
  for (const l of HEAD_RIGID_LANDMARKS) {
    const dx = landmarks[l * 3]! - cx;
    const dy = -landmarks[l * 3 + 1]! * inv - cy;
    const dz = -landmarks[l * 3 + 2]! - cz;
    spread += dx * dx + dy * dy + dz * dz;
  }
  spread = Math.sqrt(spread);
  const k = spread > 1e-9 ? canonicalSpread / spread : 1; // cm per picture unit

  for (let i = 0; i < FACE_POINTS; i++) {
    const dx = landmarks[i * 3]! - cx;
    const dy = -landmarks[i * 3 + 1]! * inv - cy;
    const dz = -landmarks[i * 3 + 2]! - cz;
    // R^T d: the columns of R are the rows of R^T
    out[i * 3] = (R[0] * dx + R[3] * dy + R[6] * dz) * k + canonicalCentroid[0];
    out[i * 3 + 1] = (R[1] * dx + R[4] * dy + R[7] * dz) * k + canonicalCentroid[1];
    out[i * 3 + 2] = (R[2] * dx + R[5] * dy + R[8] * dz) * k + canonicalCentroid[2];
  }
  return out;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * The rotation to give the head model, as a unit quaternion, from the tracker's pose matrix. With `mirror` it is the
 * rotation as seen in a mirror (the selfie view): the whole pose reflected across the x = 0 plane, S R S with S = diag(-1, 1,
 * 1), i.e. yaw and roll change sign and pitch stays. To get a full mirror image the model's x scale must be -1 as well
 * (see HeadModel); the rotation alone would turn an unmirrored face the mirrored way.
 */
export function poseRotation(matrix: ArrayLike<number>, mirror: boolean, out: Quat = { x: 0, y: 0, z: 0, w: 1 }): Quat {
  const r = rotationFromMatrix(matrix);
  const trace = r[0] + r[4] + r[8];
  let x: number, y: number, z: number, w: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = s / 4;
    x = (r[7] - r[5]) / s;
    y = (r[2] - r[6]) / s;
    z = (r[3] - r[1]) / s;
  } else if (r[0] > r[4] && r[0] > r[8]) {
    const s = Math.sqrt(1 + r[0] - r[4] - r[8]) * 2;
    w = (r[7] - r[5]) / s;
    x = s / 4;
    y = (r[1] + r[3]) / s;
    z = (r[2] + r[6]) / s;
  } else if (r[4] > r[8]) {
    const s = Math.sqrt(1 + r[4] - r[0] - r[8]) * 2;
    w = (r[2] - r[6]) / s;
    x = (r[1] + r[3]) / s;
    y = s / 4;
    z = (r[5] + r[7]) / s;
  } else {
    const s = Math.sqrt(1 + r[8] - r[0] - r[4]) * 2;
    w = (r[3] - r[1]) / s;
    x = (r[2] + r[6]) / s;
    y = (r[5] + r[7]) / s;
    z = s / 4;
  }
  const n = Math.hypot(x, y, z, w) || 1;
  out.x = x / n;
  out.y = mirror ? -y / n : y / n;
  out.z = mirror ? -z / n : z / n;
  out.w = w / n;
  return out;
}

/** Distance (cm) over which a ring vertex drags the shell vertices around it along. */
export const SHELL_FOLLOW_RADIUS = 8;

/**
 * Which face-ring vertices each shell vertex follows, precomputed from the neutral head: the nearest `count` ring vertices
 * with inverse-distance weights (summing to 1), and an influence factor falling linearly from 1 at the ring to 0 at
 * `radius`. The shell's own positions are static; it only takes a share of how far the live ring moved from neutral.
 */
export interface ShellFollow {
  readonly count: number;
  /** `count` ring indices (into the ring array) per shell vertex. */
  readonly ring: Uint16Array;
  /** `count` weights per shell vertex, summing to 1. */
  readonly weights: Float32Array;
  /** 0..1 per shell vertex: how much of the ring's displacement it takes. */
  readonly influence: Float32Array;
}

export function buildShellFollow(
  neutralRing: ArrayLike<number>,
  shellPositions: ArrayLike<number>,
  count = 3,
  radius: number = SHELL_FOLLOW_RADIUS,
): ShellFollow {
  const ringCount = neutralRing.length / 3;
  const shellCount = shellPositions.length / 3;
  const ring = new Uint16Array(shellCount * count);
  const weights = new Float32Array(shellCount * count);
  const influence = new Float32Array(shellCount);
  const order = Array.from({ length: ringCount }, (_, i) => i);
  const dist = new Float64Array(ringCount);
  for (let v = 0; v < shellCount; v++) {
    for (let j = 0; j < ringCount; j++) {
      dist[j] = Math.hypot(
        shellPositions[v * 3]! - neutralRing[j * 3]!,
        shellPositions[v * 3 + 1]! - neutralRing[j * 3 + 1]!,
        shellPositions[v * 3 + 2]! - neutralRing[j * 3 + 2]!,
      );
    }
    order.sort((a, b) => dist[a]! - dist[b]! || a - b);
    let total = 0;
    for (let k = 0; k < count; k++) total += 1 / (dist[order[k]!]! + 0.25);
    for (let k = 0; k < count; k++) {
      ring[v * count + k] = order[k]!;
      weights[v * count + k] = 1 / (dist[order[k]!]! + 0.25) / total;
    }
    influence[v] = Math.min(1, Math.max(0, 1 - dist[order[0]!]! / radius));
  }
  return { count, ring, weights, influence };
}

/** Per-shell-vertex offsets (3 floats each, written to `out`) for a live ring against its neutral positions. */
export function shellFollowOffsets(
  follow: ShellFollow,
  neutralRing: ArrayLike<number>,
  liveRing: ArrayLike<number>,
  out: Float32Array,
): void {
  const { count, ring, weights, influence } = follow;
  for (let v = 0; v < influence.length; v++) {
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (let k = 0; k < count; k++) {
      const j = ring[v * count + k]! * 3;
      const w = weights[v * count + k]!;
      dx += w * (liveRing[j]! - neutralRing[j]!);
      dy += w * (liveRing[j + 1]! - neutralRing[j + 1]!);
      dz += w * (liveRing[j + 2]! - neutralRing[j + 2]!);
    }
    const f = influence[v]!;
    out[v * 3] = dx * f;
    out[v * 3 + 1] = dy * f;
    out[v * 3 + 2] = dz * f;
  }
}

/**
 * One material id per shell triangle. The shell's materials are per vertex, but a triangle is drawn in one colour, so it takes
 * the material most of its shell corners have (face corners, the ring landmarks, do not vote); ties go to the lowest id, which
 * keeps skin (0) at the hairline and the neck (2) from spreading.
 */
export function shellTriangleMaterials(indices: ArrayLike<number>, materials: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(indices.length / 3);
  const votes = [0, 0, 0, 0];
  for (let t = 0; t < out.length; t++) {
    votes.fill(0);
    for (let k = 0; k < 3; k++) {
      const id = indices[t * 3 + k]!;
      if (isShellId(id)) votes[materials[shellVertex(id)]!] = votes[materials[shellVertex(id)]!]! + 1;
    }
    let best = 0;
    for (let m = 1; m < votes.length; m++) if (votes[m]! > votes[best]!) best = m;
    out[t] = best;
  }
  return out;
}
