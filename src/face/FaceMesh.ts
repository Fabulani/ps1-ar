import * as THREE from 'three';
import { Ps1Material } from '../render/Ps1Material';
import type { Ps1Pipeline } from '../render/Ps1Pipeline';
import { posteriseLevels, videoTexCoords } from './atlasMath';
import { FaceAtlas, DEFAULT_ATLAS_SIZE } from './FaceAtlas';
import { createFaceView, faceIndices, projectionTerms, updateFaceView, type FaceView } from './faceGeometry';
import { DEFAULT_FACE_DETAIL, PS1_FACES, type FaceDetail, type Ps1Face } from './ps1Face';

export const DEFAULT_DEPTH_SCALE = 1.5;

/**
 * The PS1 face: the decimated mesh in view space (glued to the camera picture by faceGeometry), textured with the
 * baked face atlas through the PS1 material. Feed it each new tracking result with {@link update} and clear it when the
 * face is lost; it hooks into the pipeline's `beforeScene` to rebuild the geometry (cheap: at most ~160 vertices) and
 * re-bake the atlas when needed, so it always follows the current cover-fit / mirror / camera aspect. The topology
 * ("detail") can be switched at any time; the geometry of the old one is disposed.
 */
export class FaceMesh {
  readonly mesh: THREE.Mesh;
  readonly atlas: FaceAtlas;
  /** "Show mesh" switch; the mesh is only drawn while there is a face as well. */
  showMesh = true;
  depthScale = DEFAULT_DEPTH_SCALE;

  private readonly material = new Ps1Material();
  private geometry!: THREE.BufferGeometry;
  private view!: FaceView;
  private readonly landmarks = new Float32Array(478 * 3);
  private videoUv!: Float32Array;
  private hasFace = false;
  private geometryDirty = false;
  private bakeDue = false;
  private baked = false;
  /** Winding of the index buffer of the current geometry (it is rewritten in place when the mirror flips). */
  private indexMirror = false;
  private lastKey = '';
  private _bounds: [number, number, number, number] | null = null;
  private _face: Ps1Face;
  private readonly callback = (renderer: THREE.WebGLRenderer): void => this.sync(renderer);

  constructor(
    private readonly pipeline: Ps1Pipeline,
    atlasSize: number = DEFAULT_ATLAS_SIZE,
    detail: FaceDetail = DEFAULT_FACE_DETAIL,
  ) {
    this._face = PS1_FACES[detail];
    this.atlas = new FaceAtlas(atlasSize, this._face);
    this.buildGeometry();
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.material.setAtlas(this.atlas.texture, this.atlas.size);
    pipeline.scene3d.add(this.mesh);
    pipeline.beforeScene.push(this.callback);
  }

  /** The topology in use. */
  get face(): Ps1Face {
    return this._face;
  }

  get visible(): boolean {
    return this.mesh.visible;
  }

  /** Mesh bounding box in the low-res target's NDC [minX, minY, maxX, maxY], or null before the first face. */
  get bounds(): [number, number, number, number] | null {
    return this.hasFace ? this._bounds : null;
  }

  get bakes(): number {
    return this.atlas.bakes;
  }

  setLighting(on: boolean): void {
    this.material.setLighting(on);
  }

  /** Flat shading (one light term per triangle) instead of Gouraud (interpolated per-vertex light). */
  setFlatShading(on: boolean): void {
    this.material.setFlat(on);
  }

  /** Switch the topology. The old geometry's GPU buffers are disposed; the atlas is re-baked from the current face. */
  setDetail(detail: FaceDetail): void {
    const face = PS1_FACES[detail];
    if (face === this._face) return;
    this._face = face;
    const old = this.geometry;
    this.buildGeometry();
    this.mesh.geometry = this.geometry;
    old.dispose();
    this.atlas.setFace(face);
    this.geometryDirty = true;
    this.bakeDue = this.hasFace;
  }

  /** Posterise the baked atlas colours to `levels` per channel (off = full 8-bit colour). */
  setPosterise(on: boolean, levels: number): void {
    const n = posteriseLevels(on, levels);
    if (n === this.atlas.levels) return;
    this.atlas.setLevels(n);
    this.bakeDue = this.hasFace;
  }

  setAtlasSize(size: number): void {
    if (size === this.atlas.size) return;
    this.atlas.setSize(size);
    this.material.setAtlas(this.atlas.texture, size);
    this.bakeDue = this.hasFace; // rebake from the current face right away
  }

  /** A new tracking result: copies the landmarks (the tracker reuses its buffer) and schedules geometry + atlas updates. */
  update(landmarks: ArrayLike<number>): void {
    for (let i = 0; i < this.landmarks.length; i++) this.landmarks[i] = landmarks[i]!;
    this.hasFace = true;
    this.geometryDirty = true;
    this.bakeDue = true;
  }

  /** No face (lost): hide the mesh. */
  clear(): void {
    this.hasFace = false;
    this.bakeDue = false;
  }

  dispose(): void {
    const i = this.pipeline.beforeScene.indexOf(this.callback);
    if (i >= 0) this.pipeline.beforeScene.splice(i, 1);
    this.pipeline.scene3d.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this.atlas.dispose();
  }

  private buildGeometry(): void {
    const face = this._face;
    this.view = createFaceView(face);
    this.videoUv = new Float32Array(face.vertexCount * 2);
    this.indexMirror = false;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.view.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(this.view.normals, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(face.uvs), 2));
    this.geometry.setIndex(new THREE.BufferAttribute(Uint16Array.from(faceIndices(face, false)), 1));
  }

  private sync(renderer: THREE.WebGLRenderer): void {
    if (!this.hasFace) {
      this.mesh.visible = false;
      return;
    }
    const { pipeline } = this;
    const fit = pipeline.videoFit;
    const proj = projectionTerms(pipeline.camera3d.projectionMatrix);

    // Rebuild when there is a new result, or when what the placement depends on changed (resize, rotation, depth slider).
    const key = `${fit.scale.x},${fit.scale.y},${fit.mirror},${proj.p00},${proj.p11},${this.depthScale}`;
    if (this.geometryDirty || key !== this.lastKey) {
      this.lastKey = key;
      this.geometryDirty = false;
      updateFaceView(this.view, this.landmarks, fit, proj, this.depthScale);
      if (this.indexMirror !== fit.mirror) {
        // Rewrite the index buffer in place: replacing the attribute would orphan its GL buffer.
        const index = this.geometry.getIndex()!;
        (index.array as Uint16Array).set(faceIndices(this._face, fit.mirror));
        index.needsUpdate = true;
        this.indexMirror = fit.mirror;
      }
      this.geometry.getAttribute('position').needsUpdate = true;
      this.geometry.getAttribute('normal').needsUpdate = true;
      this._bounds = this.computeBounds(proj);
    }

    const source = pipeline.sourceTexture;
    if (this.bakeDue && source) {
      videoTexCoords(this._face, this.landmarks, this.videoUv);
      this.atlas.bake(renderer, source, this.videoUv);
      this.bakeDue = false;
      this.baked = true;
    }

    this.material.sync(pipeline.parts, pipeline.lowResSize);
    this.mesh.visible = this.showMesh && this.baked;
  }

  private computeBounds(proj: { p00: number; p11: number }): [number, number, number, number] {
    const p = this.view.positions;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < this._face.vertexCount; i++) {
      const d = -p[i * 3 + 2]!;
      const x = (proj.p00 * p[i * 3]!) / d;
      const y = (proj.p11 * p[i * 3 + 1]!) / d;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    return [minX, minY, maxX, maxY];
  }
}
