import * as THREE from 'three';
import { Ps1Material } from '../render/Ps1Material';
import { DEFAULT_HAIR_RGB, DEFAULT_SKIN_RGB, neckColour, type Rgb } from './headColours';
import {
  buildShellFollow,
  poseRotation,
  shellFollowOffsets,
  shellTriangleMaterials,
  toHeadLocal,
  type Quat,
} from './headGeometry';
import { CANONICAL_FACE } from './canonicalFace';
import { PS1_FACES } from './ps1Face';
import { PS1_HEAD, isShellId, shellVertex } from './ps1Head';

/** What the head needs from a tracking result: the tracker's `TrackedFace` fits as it is. */
export interface HeadFrame {
  /** 478 x (x, y, z), normalised image coordinates as in TrackedFace.landmarks. */
  landmarks: ArrayLike<number>;
  /** 4x4 face-to-camera transform, column-major (TrackedFace.matrix). Without it the frame cannot be used. */
  matrix: ArrayLike<number> | null;
  /** Video width / height, default 1 (TrackedFace.aspect). */
  aspect?: number;
}

export interface HeadModelOptions {
  /** Baked face atlas (see FaceAtlas); can be set later with {@link HeadModel.setAtlas}. */
  atlas?: THREE.Texture | null;
  /** Atlas width = height in texels (default 256, FaceAtlas' default). */
  atlasSize?: number;
  /** Model units per head-local cm (default 0.1: the head is about 1.9 units in radius, which suits a camera with a 0.1..100 range). */
  scale?: number;
  /** Mirror the model like a selfie view: mirrored pose and x scale -1 (default true). */
  mirror?: boolean;
  skin?: Rgb;
  hair?: Rgb;
}

export interface HeadStats {
  triangles: number;
  vertices: number;
  visible: boolean;
}

export const DEFAULT_HEAD_SCALE = 0.1;
const COLOUR_TEXTURE_SIZE = 4;

const low = PS1_FACES.low;
const faceCount = low.vertexCount;
const shellCount = PS1_HEAD.shellVertexCount;
const shellTriCount = PS1_HEAD.shellTriangleCount;
const centre = PS1_HEAD.center;

/** Vertex number in the combined list (face vertices, then shell vertices) of an id of the shell triangle list. */
const combinedIndex = (() => {
  const byLandmark = new Map<number, number>();
  low.landmarkIndices.forEach((l, i) => byLandmark.set(l, i));
  return (id: number): number => {
    if (isShellId(id)) return faceCount + shellVertex(id);
    const i = byLandmark.get(id);
    if (i === undefined) throw new Error(`landmark ${id} is not in the low face`);
    return i;
  };
})();

/** All triangles of the head (low face, then shell) as combined vertex numbers. */
const combinedTriangles: Uint16Array = (() => {
  const out = new Uint16Array(low.indices.length + PS1_HEAD.shellIndices.length);
  out.set(low.indices);
  PS1_HEAD.shellIndices.forEach((id, i) => (out[low.indices.length + i] = combinedIndex(id)));
  return out;
})();

/** Neutral canonical positions (cm) of the ring landmarks and of the shell vertices. */
const neutralRing = (() => {
  const out = new Float32Array(PS1_HEAD.ring.length * 3);
  PS1_HEAD.ring.forEach((l, j) => out.set(CANONICAL_FACE.positions.subarray(l * 3, l * 3 + 3), j * 3));
  return out;
})();
const follow = buildShellFollow(neutralRing, PS1_HEAD.shellPositions);

/**
 * The live low-poly PS1 head: the face (the "low" topology, textured with the baked face atlas through planar UVs) closed by
 * a static skull / ears / neck shell (src/face/ps1Head.ts, solid skin / hair / neck colours), both drawn with the PS1 material,
 * so vertex snap, affine texturing, flat shading and the headlight apply to them like to the rest of the scene.
 *
 * Feed it each tracking result with {@link update}. The face vertices follow the live expression (head-local space, see
 * headGeometry.ts); the shell vertices on the face boundary are those same points, so the seam never opens, and the other
 * shell vertices follow the boundary partly. The head's pose is the object's quaternion: `object3d` rotates about the middle
 * of the skull, which sits at the origin, so it is already centred for an orbiting camera. Everything is in model units
 * (`scale` per head-local cm; the default 0.1 makes the head about 1.9 in radius). With `mirror` (the default) the model is
 * a selfie-style mirror image: the pose is mirrored and x is flipped (a negative object scale, which three.js draws with a
 * flipped winding).
 *
 * `object3d` is hidden until the first usable frame; after that the last pose stays when frames stop coming.
 */
export class HeadModel {
  readonly object3d = new THREE.Group();
  /** Radius of a sphere around the origin that holds the whole head, in model units. */
  readonly radius: number;
  readonly faceMesh: THREE.Mesh;
  readonly shellMesh: THREE.Mesh;

  private readonly faceMaterial = new Ps1Material();
  private readonly shellMaterial = new Ps1Material();
  private readonly faceGeometry = new THREE.BufferGeometry();
  private readonly shellGeometry = new THREE.BufferGeometry();
  private readonly colourData = new Uint8Array(COLOUR_TEXTURE_SIZE * COLOUR_TEXTURE_SIZE * 4);
  private readonly colourTexture: THREE.DataTexture;
  private readonly scale: number;
  private mirror: boolean;
  private hasFrame = false;
  private disposed = false;

  // scratch / state buffers (no allocation per update)
  private readonly local = new Float32Array(468 * 3);
  private readonly liveRing = new Float32Array(PS1_HEAD.ring.length * 3);
  private readonly offsets = new Float32Array(shellCount * 3);
  private readonly positions = new Float32Array((faceCount + shellCount) * 3); // combined, head-local cm around the pivot
  private readonly normals = new Float32Array((faceCount + shellCount) * 3);
  private readonly facePositions: Float32Array;
  private readonly faceNormals: Float32Array;
  private readonly shellPositions = new Float32Array(shellTriCount * 9);
  private readonly shellNormals = new Float32Array(shellTriCount * 9);
  private readonly quat: Quat = { x: 0, y: 0, z: 0, w: 1 };

  constructor(options: HeadModelOptions = {}) {
    this.scale = options.scale ?? DEFAULT_HEAD_SCALE;
    this.mirror = options.mirror ?? true;
    this.radius = PS1_HEAD.radius * this.scale;

    // Face: its own mesh, atlas texture, planar UVs.
    this.facePositions = new Float32Array(faceCount * 3);
    this.faceNormals = new Float32Array(faceCount * 3);
    this.faceGeometry.setAttribute('position', new THREE.BufferAttribute(this.facePositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.faceGeometry.setAttribute('normal', new THREE.BufferAttribute(this.faceNormals, 3).setUsage(THREE.DynamicDrawUsage));
    this.faceGeometry.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(low.uvs), 2));
    this.faceGeometry.setIndex(new THREE.BufferAttribute(Uint16Array.from(low.indices), 1));
    this.faceMaterial.setAtlas(options.atlas ?? null, options.atlasSize ?? 256);

    // Shell: drawn from separate triangle corners so each triangle can have its own solid colour.
    this.shellGeometry.setAttribute('position', new THREE.BufferAttribute(this.shellPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.shellGeometry.setAttribute('normal', new THREE.BufferAttribute(this.shellNormals, 3).setUsage(THREE.DynamicDrawUsage));
    const triMaterial = shellTriangleMaterials(PS1_HEAD.shellIndices, PS1_HEAD.shellMaterials);
    const uv = new Float32Array(shellTriCount * 6);
    for (let t = 0; t < shellTriCount; t++) {
      for (let k = 0; k < 3; k++) {
        uv[(t * 3 + k) * 2] = (triMaterial[t]! + 0.5) / COLOUR_TEXTURE_SIZE;
        uv[(t * 3 + k) * 2 + 1] = 0.5;
      }
    }
    this.shellGeometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.colourTexture = new THREE.DataTexture(this.colourData, COLOUR_TEXTURE_SIZE, COLOUR_TEXTURE_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.colourTexture.minFilter = THREE.NearestFilter;
    this.colourTexture.magFilter = THREE.NearestFilter;
    this.colourTexture.generateMipmaps = false;
    this.colourTexture.colorSpace = THREE.NoColorSpace;
    this.shellMaterial.setAtlas(this.colourTexture, COLOUR_TEXTURE_SIZE);
    this.setColours(options.skin ?? DEFAULT_SKIN_RGB, options.hair ?? DEFAULT_HAIR_RGB);

    for (const m of [this.faceMaterial, this.shellMaterial]) m.setFlat(true);
    this.faceMesh = new THREE.Mesh(this.faceGeometry, this.faceMaterial);
    this.shellMesh = new THREE.Mesh(this.shellGeometry, this.shellMaterial);
    for (const mesh of [this.faceMesh, this.shellMesh]) mesh.frustumCulled = false; // the vertices move
    this.object3d.add(this.faceMesh, this.shellMesh);
    this.object3d.visible = false;
    this.applyMirror();

    // Neutral head until the first frame.
    for (let i = 0; i < faceCount; i++) {
      const l = low.landmarkIndices[i]!;
      for (let k = 0; k < 3; k++) this.positions[i * 3 + k] = CANONICAL_FACE.positions[l * 3 + k]! - centre[k]!;
    }
    for (let v = 0; v < shellCount; v++) {
      for (let k = 0; k < 3; k++) this.positions[(faceCount + v) * 3 + k] = PS1_HEAD.shellPositions[v * 3 + k]! - centre[k]!;
    }
    this.writeBuffers();
  }

  /** The face materials of the model (both are PS1 materials); the view syncs the look parts into them. */
  get materials(): readonly Ps1Material[] {
    return [this.faceMaterial, this.shellMaterial];
  }

  get stats(): HeadStats {
    return {
      triangles: low.triangleCount + shellTriCount,
      vertices: faceCount + shellCount,
      visible: this.object3d.visible,
    };
  }

  /**
   * A new tracking result: updates the expression and the pose. `null`, or a frame without a pose matrix, keeps the last
   * pose and expression.
   */
  update(frame: HeadFrame | null): void {
    if (this.disposed || !frame || !frame.matrix || frame.matrix.length < 16) return;
    toHeadLocal(frame.landmarks, frame.matrix, frame.aspect ?? 1, this.local);
    const L = this.local;
    const P = this.positions;
    for (let i = 0; i < faceCount; i++) {
      const l = low.landmarkIndices[i]! * 3;
      P[i * 3] = L[l]! - centre[0];
      P[i * 3 + 1] = L[l + 1]! - centre[1];
      P[i * 3 + 2] = L[l + 2]! - centre[2];
    }
    for (let j = 0; j < PS1_HEAD.ring.length; j++) {
      const l = PS1_HEAD.ring[j]! * 3;
      this.liveRing[j * 3] = L[l]!;
      this.liveRing[j * 3 + 1] = L[l + 1]!;
      this.liveRing[j * 3 + 2] = L[l + 2]!;
    }
    shellFollowOffsets(follow, neutralRing, this.liveRing, this.offsets);
    for (let v = 0; v < shellCount; v++) {
      for (let k = 0; k < 3; k++) {
        P[(faceCount + v) * 3 + k] = PS1_HEAD.shellPositions[v * 3 + k]! + this.offsets[v * 3 + k]! - centre[k]!;
      }
    }
    // The ring vertices of the shell are the face vertices themselves (combinedIndex maps them), so the seam stays closed.
    this.writeBuffers();

    const q = poseRotation(frame.matrix, this.mirror, this.quat);
    this.object3d.quaternion.set(q.x, q.y, q.z, q.w);
    if (!this.hasFrame) {
      this.hasFrame = true;
      this.object3d.visible = true;
    }
  }

  /** Atlas texture of the face (owned by the caller) and its size in texels. */
  setAtlas(texture: THREE.Texture | null, size: number): void {
    this.faceMaterial.setAtlas(texture, size);
  }

  /** Skin and hair colours (display bytes); the neck is the skin a little darker. */
  setColours(skin: Rgb, hair: Rgb): void {
    const colours = [skin, hair, neckColour(skin), skin];
    for (let row = 0; row < COLOUR_TEXTURE_SIZE; row++) {
      colours.forEach((c, column) => this.colourData.set([c[0], c[1], c[2], 255], (row * COLOUR_TEXTURE_SIZE + column) * 4));
    }
    this.colourTexture.needsUpdate = true;
  }

  /** Selfie-style mirror image on or off. Takes effect now for the scale and with the next frame for the pose. */
  setMirror(mirror: boolean): void {
    if (mirror === this.mirror) return;
    const q = this.object3d.quaternion;
    if (this.hasFrame) q.set(q.x, -q.y, -q.z, q.w); // mirror the pose we already have: S R S is its own inverse
    this.mirror = mirror;
    this.applyMirror();
  }

  setFlatShading(on: boolean): void {
    for (const m of [this.faceMaterial, this.shellMaterial]) m.setFlat(on);
  }

  setLighting(on: boolean): void {
    for (const m of [this.faceMaterial, this.shellMaterial]) m.setLighting(on);
  }

  dispose(): void {
    this.disposed = true;
    this.object3d.remove(this.faceMesh, this.shellMesh);
    this.faceGeometry.dispose();
    this.shellGeometry.dispose();
    this.faceMaterial.dispose();
    this.shellMaterial.dispose();
    this.colourTexture.dispose();
  }

  private applyMirror(): void {
    this.object3d.scale.set(this.mirror ? -this.scale : this.scale, this.scale, this.scale);
  }

  /** Normals from the combined positions, then copy to the face attributes and the shell's separate corners. */
  private writeBuffers(): void {
    const P = this.positions;
    const N = this.normals;
    N.fill(0);
    const T = combinedTriangles;
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t]! * 3;
      const b = T[t + 1]! * 3;
      const c = T[t + 2]! * 3;
      const ux = P[b]! - P[a]!;
      const uy = P[b + 1]! - P[a + 1]!;
      const uz = P[b + 2]! - P[a + 2]!;
      const vx = P[c]! - P[a]!;
      const vy = P[c + 1]! - P[a + 1]!;
      const vz = P[c + 2]! - P[a + 2]!;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) {
        N[k] = N[k]! + nx;
        N[k + 1] = N[k + 1]! + ny;
        N[k + 2] = N[k + 2]! + nz;
      }
    }
    for (let i = 0; i < N.length; i += 3) {
      const len = Math.hypot(N[i]!, N[i + 1]!, N[i + 2]!);
      if (len > 1e-12) {
        N[i] = N[i]! / len;
        N[i + 1] = N[i + 1]! / len;
        N[i + 2] = N[i + 2]! / len;
      } else {
        N[i] = 0;
        N[i + 1] = 0;
        N[i + 2] = 1;
      }
    }
    this.facePositions.set(P.subarray(0, faceCount * 3));
    this.faceNormals.set(N.subarray(0, faceCount * 3));
    const shellIdx = T.subarray(low.indices.length);
    for (let c = 0; c < shellIdx.length; c++) {
      const v = shellIdx[c]! * 3;
      this.shellPositions[c * 3] = P[v]!;
      this.shellPositions[c * 3 + 1] = P[v + 1]!;
      this.shellPositions[c * 3 + 2] = P[v + 2]!;
      this.shellNormals[c * 3] = N[v]!;
      this.shellNormals[c * 3 + 1] = N[v + 1]!;
      this.shellNormals[c * 3 + 2] = N[v + 2]!;
    }
    for (const g of [this.faceGeometry, this.shellGeometry]) {
      g.getAttribute('position').needsUpdate = true;
      g.getAttribute('normal').needsUpdate = true;
    }
  }
}
