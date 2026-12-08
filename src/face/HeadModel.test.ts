import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Ps1Material } from '../render/Ps1Material';
import { CANONICAL_FACE } from './canonicalFace';
import { HeadModel, type HeadFrame } from './HeadModel';
import { poseRotation, shellTriangleMaterials } from './headGeometry';
import { PS1_FACES } from './ps1Face';
import { PS1_HEAD } from './ps1Head';

const low = PS1_FACES.low;
const canon = CANONICAL_FACE.positions;
const SCALE = 0.1;

function poseMatrix(pitch: number, yaw: number, roll: number, t: [number, number, number] = [0, 0, -40]): Float32Array {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
  const out = Float32Array.from(m.elements);
  out[12] = t[0];
  out[13] = t[1];
  out[14] = t[2];
  return out;
}

/** Tracker-style landmarks (478 x 3, normalised image coordinates) for a head-local face posed by `matrix` (orthographic, 40 cm wide picture). */
function landmarksFor(local: ArrayLike<number>, matrix: ArrayLike<number>, aspect: number): Float32Array {
  const out = new Float32Array(478 * 3);
  const widthCm = 40;
  for (let i = 0; i < 468; i++) {
    const [x, y, z] = [local[i * 3]!, local[i * 3 + 1]!, local[i * 3 + 2]!];
    const cx = matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!;
    const cy = matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!;
    const cz = matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!;
    out[i * 3] = 0.5 + cx / widthCm;
    out[i * 3 + 1] = 0.5 - (cy * aspect) / widthCm;
    out[i * 3 + 2] = -cz / widthCm;
  }
  return out;
}

function frame(opts: { pitch?: number; yaw?: number; roll?: number; chinDown?: number; aspect?: number } = {}): HeadFrame {
  const { pitch = 0, yaw = 0, roll = 0, chinDown = 0, aspect = 4 / 3 } = opts;
  const local = Float32Array.from(canon);
  for (const l of [152, 400, 176, 379, 150, 17, 14]) local[l * 3 + 1] = local[l * 3 + 1]! - chinDown; // jaw opens: the chin, jaw line and lower lip drop
  const matrix = poseMatrix(pitch, yaw, roll);
  return { landmarks: landmarksFor(local, matrix, aspect), matrix, aspect };
}

const centre = PS1_HEAD.center;
const faceVertexOf = (landmark: number): number => low.landmarkIndices.indexOf(landmark);
const attr = (mesh: THREE.Mesh, name: string): THREE.BufferAttribute => mesh.geometry.getAttribute(name) as THREE.BufferAttribute;
const point = (a: THREE.BufferAttribute, i: number): number[] => [a.getX(i), a.getY(i), a.getZ(i)];
const canonicalLocal = (l: number): number[] => [canon[l * 3]! - centre[0], canon[l * 3 + 1]! - centre[1], canon[l * 3 + 2]! - centre[2]];

function make(opts: ConstructorParameters<typeof HeadModel>[0] = {}): HeadModel {
  return new HeadModel({ scale: SCALE, ...opts });
}

describe('HeadModel buffers', () => {
  it('has a face mesh and a shell mesh sized for the topology, and reports its stats', () => {
    const head = make();
    const [face, shell] = head.object3d.children as THREE.Mesh[];
    expect(attr(face!, 'position').count).toBe(low.vertexCount);
    expect(attr(face!, 'uv').count).toBe(low.vertexCount);
    expect(attr(face!, 'normal').count).toBe(low.vertexCount);
    expect(face!.geometry.getIndex()!.count).toBe(low.triangleCount * 3);
    // the shell is drawn from separate corners (one colour per triangle)
    expect(attr(shell!, 'position').count).toBe(PS1_HEAD.shellTriangleCount * 3);
    expect(attr(shell!, 'uv').count).toBe(PS1_HEAD.shellTriangleCount * 3);
    expect(attr(shell!, 'normal').count).toBe(PS1_HEAD.shellTriangleCount * 3);
    expect(head.stats).toEqual({
      triangles: low.triangleCount + PS1_HEAD.shellTriangleCount,
      vertices: low.vertexCount + PS1_HEAD.shellVertexCount,
      visible: false,
    });
    expect(face!.material).toBeInstanceOf(Ps1Material);
    expect(shell!.material).toBeInstanceOf(Ps1Material);
    expect(face!.material).not.toBe(shell!.material);
  });

  it('starts as the neutral head centred on the pivot, in head-local cm scaled by the model scale', () => {
    const head = make();
    const face = head.object3d.children[0] as THREE.Mesh;
    const p = point(attr(face, 'position'), faceVertexOf(10));
    canonicalLocal(10).forEach((v, k) => expect(p[k]).toBeCloseTo(v, 4));
    expect(head.object3d.scale.y).toBeCloseTo(SCALE, 9);
    expect(head.radius).toBeCloseTo(PS1_HEAD.radius * SCALE, 9);
    // the neutral head's bounding sphere around the origin is the radius, and the head is centred on it
    const box = new THREE.Box3().setFromObject(head.object3d);
    const mid = box.getCenter(new THREE.Vector3());
    expect(Math.hypot(mid.x, mid.y, mid.z)).toBeLessThan(head.radius * 0.35);
    for (const corner of [box.min, box.max]) expect(corner.length()).toBeLessThanOrEqual(head.radius * 1.75);
  });

  it('gives the face the planar atlas UVs and the shell one solid colour texel per triangle', () => {
    const head = make();
    const face = head.object3d.children[0] as THREE.Mesh;
    const shell = head.object3d.children[1] as THREE.Mesh;
    for (let i = 0; i < low.vertexCount; i++) {
      expect(attr(face, 'uv').getX(i)).toBeCloseTo(low.uvs[i * 2]!, 6);
      expect(attr(face, 'uv').getY(i)).toBeCloseTo(low.uvs[i * 2 + 1]!, 6);
    }
    const materials = shellTriangleMaterials(PS1_HEAD.shellIndices, PS1_HEAD.shellMaterials);
    const uv = attr(shell, 'uv');
    for (let t = 0; t < PS1_HEAD.shellTriangleCount; t++) {
      const u = uv.getX(t * 3);
      expect(Math.floor(u * 4)).toBe(materials[t]);
      for (let k = 1; k < 3; k++) expect(uv.getX(t * 3 + k)).toBe(u); // constant over the triangle
    }
  });
});

describe('HeadModel colours', () => {
  const texel = (head: HeadModel, column: number): number[] => {
    const material = (head.object3d.children[1] as THREE.Mesh).material as Ps1Material;
    const tex = material.uniforms.tAtlas!.value as THREE.DataTexture;
    expect(material.uniforms.uAtlasSize!.value).toBe(4);
    return Array.from(tex.image.data!.slice(column * 4, column * 4 + 4));
  };

  it('writes skin, hair and a darker neck into the 4 x 4 colour texture', () => {
    const head = make();
    head.setColours([200, 150, 120], [60, 40, 30]);
    expect(texel(head, 0)).toEqual([200, 150, 120, 255]);
    expect(texel(head, 1)).toEqual([60, 40, 30, 255]);
    const neck = texel(head, 2);
    expect(neck[0]!).toBeLessThan(200);
    expect(neck[0]!).toBeGreaterThan(140);
    expect(neck[3]).toBe(255);
    // every row of the texture carries the same colours (the shell samples the middle row)
    const data = ((head.object3d.children[1] as THREE.Mesh).material as Ps1Material).uniforms.tAtlas!.value.image.data as Uint8Array;
    for (let row = 1; row < 4; row++) expect(Array.from(data.slice(row * 16, row * 16 + 16))).toEqual(Array.from(data.slice(0, 16)));
  });

  it('has default colours before setColours is called', () => {
    const head = make();
    expect(texel(head, 1).slice(0, 3)).toEqual([60, 40, 30]);
    expect(texel(head, 0)[3]).toBe(255);
  });
});

describe('HeadModel atlas and look', () => {
  it('uses the given atlas texture for the face and a setter to swap it', () => {
    const first = new THREE.Texture();
    const head = make({ atlas: first, atlasSize: 128 });
    const faceMaterial = (head.object3d.children[0] as THREE.Mesh).material as Ps1Material;
    expect(faceMaterial.uniforms.tAtlas!.value).toBe(first);
    expect(faceMaterial.uniforms.uAtlasSize!.value).toBe(128);
    const second = new THREE.Texture();
    head.setAtlas(second, 64);
    expect(faceMaterial.uniforms.tAtlas!.value).toBe(second);
    expect(faceMaterial.uniforms.uAtlasSize!.value).toBe(64);
  });

  it('forwards flat shading and lighting to both materials (flat by default)', () => {
    const head = make();
    const materials = (head.object3d.children as THREE.Mesh[]).map((m) => m.material as Ps1Material);
    for (const m of materials) expect(m.uniforms.uFlat!.value).toBe(1);
    head.setFlatShading(false);
    head.setLighting(false);
    for (const m of materials) {
      expect(m.uniforms.uFlat!.value).toBe(0);
      expect(m.uniforms.uLighting!.value).toBe(0);
    }
  });
});

describe('HeadModel.update', () => {
  it('is hidden until the first frame, ignores null and frames without a pose, and keeps the last pose afterwards', () => {
    const head = make();
    head.update(null);
    expect(head.stats.visible).toBe(false);
    head.update({ ...frame(), matrix: null });
    expect(head.stats.visible).toBe(false);

    head.update(frame({ yaw: 0.5 }));
    expect(head.stats.visible).toBe(true);
    const q = head.object3d.quaternion.clone();
    const face = head.object3d.children[0] as THREE.Mesh;
    const before = Array.from(attr(face, 'position').array);
    head.update(null);
    head.update({ ...frame({ yaw: -0.2 }), matrix: null });
    expect(head.stats.visible).toBe(true);
    expect(head.object3d.quaternion.equals(q)).toBe(true);
    expect(Array.from(attr(face, 'position').array)).toEqual(before);
  });

  it('puts a neutral frontal face back on the canonical landmarks, centred on the pivot', () => {
    const head = make();
    head.update(frame());
    const face = head.object3d.children[0] as THREE.Mesh;
    for (let i = 0; i < low.vertexCount; i++) {
      const l = low.landmarkIndices[i]!;
      point(attr(face, 'position'), i).forEach((v, k) => expect(v).toBeCloseTo(canonicalLocal(l)[k]!, 1));
    }
    expect(head.object3d.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-3);
  });

  it('moves the face vertices and the ring with an expression, and the shell follows without opening the seam', () => {
    const head = make();
    const face = head.object3d.children[0] as THREE.Mesh;
    const shell = head.object3d.children[1] as THREE.Mesh;
    head.update(frame());
    const neutralShell = Array.from(attr(shell, 'position').array);
    head.update(frame({ chinDown: 1.5 }));

    const chin = faceVertexOf(152);
    expect(point(attr(face, 'position'), chin)[1]).toBeCloseTo(canonicalLocal(152)[1]! - 1.5, 1);
    const lip = faceVertexOf(14);
    expect(point(attr(face, 'position'), lip)[1]).toBeCloseTo(canonicalLocal(14)[1]! - 1.5, 1);
    const nose = faceVertexOf(4);
    expect(point(attr(face, 'position'), nose)[1]).toBeCloseTo(canonicalLocal(4)[1]!, 1);

    // every shell corner that sits on a ring landmark has exactly the position of that face vertex (no gap at the seam)
    const ring = new Set(PS1_HEAD.ring);
    let shared = 0;
    for (let t = 0; t < PS1_HEAD.shellTriangleCount; t++) {
      for (let k = 0; k < 3; k++) {
        const id = PS1_HEAD.shellIndices[t * 3 + k]!;
        if (!ring.has(id)) continue;
        shared++;
        const a = point(attr(shell, 'position'), t * 3 + k);
        const b = point(attr(face, 'position'), faceVertexOf(id));
        a.forEach((v, c) => expect(v).toBe(b[c]));
      }
    }
    expect(shared).toBeGreaterThan(PS1_HEAD.ring.length); // every ring vertex is used at least once, most several times

    // shell corners near the chin went down with it; the back of the head stayed put
    const moved = Array.from(attr(shell, 'position').array).map((v, i) => v - neutralShell[i]!);
    let down = 0;
    let still = 0;
    for (let c = 0; c < moved.length / 3; c++) {
      if (moved[c * 3 + 1]! < -0.2) down++;
      if (Math.hypot(moved[c * 3]!, moved[c * 3 + 1]!, moved[c * 3 + 2]!) < 1e-4) still++;
    }
    expect(down).toBeGreaterThan(5);
    expect(still).toBeGreaterThan(50);
  });

  it('applies the (mirrored) pose as the object rotation and mirrors the model with it', () => {
    const f = frame({ pitch: 0.3, yaw: 0.6, roll: -0.2 });
    const head = make();
    head.update(f);
    const want = poseRotation(f.matrix!, true);
    expect(head.object3d.quaternion.x).toBeCloseTo(want.x, 6);
    expect(head.object3d.quaternion.y).toBeCloseTo(want.y, 6);
    expect(head.object3d.quaternion.z).toBeCloseTo(want.z, 6);
    expect(head.object3d.quaternion.w).toBeCloseTo(want.w, 6);
    expect(head.object3d.scale.x).toBeCloseTo(-SCALE, 9);
    expect(head.object3d.scale.y).toBeCloseTo(SCALE, 9);

    head.setMirror(false);
    const plain = poseRotation(f.matrix!, false);
    expect(head.object3d.quaternion.y).toBeCloseTo(plain.y, 6);
    expect(head.object3d.scale.x).toBeCloseTo(SCALE, 9);
    expect(head.object3d.quaternion.y).toBeCloseTo(-want.y, 6);

    const unmirrored = make({ mirror: false });
    unmirrored.update(f);
    expect(unmirrored.object3d.quaternion.y).toBeCloseTo(plain.y, 6);
  });

  it('keeps a mirrored model facing outwards (it is drawn with a flipped winding by three.js)', () => {
    const head = make();
    head.update(frame({ yaw: 0.4 }));
    head.object3d.updateMatrixWorld(true);
    expect(head.object3d.matrixWorld.determinant()).toBeLessThan(0);
    const plain = make({ mirror: false });
    plain.update(frame({ yaw: 0.4 }));
    plain.object3d.updateMatrixWorld(true);
    expect(plain.object3d.matrixWorld.determinant()).toBeGreaterThan(0);
  });

  it('rotates the whole head about the pivot: the nose swings round with the yaw', () => {
    const head = make({ mirror: false });
    head.update(frame({ yaw: Math.PI / 4 }));
    head.object3d.updateMatrixWorld(true);
    const face = head.object3d.children[0] as THREE.Mesh;
    const tip = new THREE.Vector3().fromBufferAttribute(attr(face, 'position'), faceVertexOf(4)).applyMatrix4(head.object3d.matrixWorld);
    const tip0 = new THREE.Vector3(...canonicalLocal(4)).multiplyScalar(SCALE);
    const expected = tip0.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4);
    expect(tip.distanceTo(expected)).toBeLessThan(0.02);
  });

  it('writes finite positions and unit normals however the face is posed', () => {
    const head = make();
    for (const f of [frame({ yaw: 1.0, pitch: -0.5 }), frame({ roll: 0.9, chinDown: 2 }), frame({ aspect: 0.5625 })]) {
      head.update(f);
      for (const mesh of head.object3d.children as THREE.Mesh[]) {
        for (const v of attr(mesh, 'position').array) expect(Number.isFinite(v)).toBe(true);
        const n = attr(mesh, 'normal');
        for (let i = 0; i < n.count; i++) expect(Math.hypot(...point(n, i))).toBeCloseTo(1, 4);
      }
    }
  });

  it('points the normals outwards on the neutral head (the shell is wound consistently with the face)', () => {
    const head = make();
    head.update(frame());
    for (const mesh of head.object3d.children as THREE.Mesh[]) {
      const p = attr(mesh, 'position');
      const n = attr(mesh, 'normal');
      let outward = 0;
      for (let i = 0; i < p.count; i++) if (p.getX(i) * n.getX(i) + p.getY(i) * n.getY(i) + p.getZ(i) * n.getZ(i) > 0) outward++;
      expect(outward / p.count).toBeGreaterThan(0.85);
    }
  });
});

describe('HeadModel.dispose', () => {
  it('releases geometries, materials and the colour texture', () => {
    const head = make();
    const disposed: string[] = [];
    for (const [i, mesh] of (head.object3d.children as THREE.Mesh[]).entries()) {
      mesh.geometry.addEventListener('dispose', () => disposed.push(`geometry${i}`));
      (mesh.material as THREE.Material).addEventListener('dispose', () => disposed.push(`material${i}`));
    }
    const tex = ((head.object3d.children[1] as THREE.Mesh).material as Ps1Material).uniforms.tAtlas!.value as THREE.Texture;
    const spy = vi.fn();
    tex.addEventListener('dispose', spy);
    head.dispose();
    expect(disposed.sort()).toEqual(['geometry0', 'geometry1', 'material0', 'material1']);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(head.object3d.children.length).toBe(0);
  });
});
