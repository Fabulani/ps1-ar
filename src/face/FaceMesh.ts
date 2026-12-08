import * as THREE from 'three';
import { Ps1Material } from '../render/Ps1Material';
import type { Ps1Pipeline } from '../render/Ps1Pipeline';
import { videoTexCoords } from './atlasMath';
import { FaceAtlas, DEFAULT_ATLAS_SIZE } from './FaceAtlas';
import { createFaceView, faceIndices, projectionTerms, updateFaceView } from './faceGeometry';
import { PS1_FACE } from './ps1Face';

export const DEFAULT_DEPTH_SCALE = 1.5;

/**
 * The PS1 face: the decimated mesh in view space (glued to the camera picture by faceGeometry), textured with the
 * baked face atlas through the PS1 material. Feed it each new tracking result with {@link update} and clear it when the
 * face is lost; it hooks into the pipeline's `beforeScene` to rebuild the geometry (cheap: ~160 vertices) and re-bake the
 * atlas when needed, so it always follows the current cover-fit / mirror / camera aspect.
 */
export class FaceMesh {
  readonly mesh: THREE.Mesh;
  readonly atlas: FaceAtlas;
  /** "Show mesh" switch; the mesh is only drawn while there is a face as well. */
  showMesh = true;
  depthScale = DEFAULT_DEPTH_SCALE;

  private readonly material = new Ps1Material();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly view = createFaceView();
  private readonly landmarks = new Float32Array(478 * 3);
  private readonly videoUv = new Float32Array(PS1_FACE.vertexCount * 2);
  private hasFace = false;
  private geometryDirty = false;
  private bakeDue = false;
  private baked = false;
  private mirror: boolean | null = null;
  private lastKey = '';
  private _bounds: [number, number, number, number] | null = null;
  private readonly callback = (renderer: THREE.WebGLRenderer): void => this.sync(renderer);

  constructor(private readonly pipeline: Ps1Pipeline, atlasSize: number = DEFAULT_ATLAS_SIZE) {
    this.atlas = new FaceAtlas(atlasSize);
    const position = new THREE.BufferAttribute(this.view.positions, 3).setUsage(THREE.DynamicDrawUsage);
    const normal = new THREE.BufferAttribute(this.view.normals, 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', position);
    this.geometry.setAttribute('normal', normal);
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(PS1_FACE.uvs), 2));
    this.geometry.setIndex(new THREE.BufferAttribute(Uint16Array.from(faceIndices(false)), 1));
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.material.setAtlas(this.atlas.texture, this.atlas.size);
    pipeline.scene3d.add(this.mesh);
    pipeline.beforeScene.push(this.callback);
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
      if (this.mirror !== fit.mirror) {
        this.mirror = fit.mirror;
        this.geometry.setIndex(new THREE.BufferAttribute(Uint16Array.from(faceIndices(fit.mirror)), 1));
      }
      this.geometry.getAttribute('position').needsUpdate = true;
      this.geometry.getAttribute('normal').needsUpdate = true;
      this._bounds = this.computeBounds(proj);
    }

    const source = pipeline.sourceTexture;
    if (this.bakeDue && source) {
      videoTexCoords(this.landmarks, this.videoUv);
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
    for (let i = 0; i < PS1_FACE.vertexCount; i++) {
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
