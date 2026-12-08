import * as THREE from 'three';
import type { PsxParts } from '../psx/parts';
import type { PipelineView } from './Ps1Pipeline';
import { Ps1Material } from './Ps1Material';
import type { Rect } from './ViewLayout';

/** The model scene's flat background, in display bytes (R, G, B). */
export const MODEL_BACKGROUND_RGB = [24, 24, 32] as const;
export const ORBIT_DEG_PER_SEC = 20;
export const MODEL_FOV_DEG = 30;
/** The camera looks slightly down on the model. */
const ELEVATION = THREE.MathUtils.degToRad(10);
/** Free space around the bounding sphere (1.15 = 15 % of the radius on every side). */
const FRAMING_MARGIN = 1.15;
/** Face colours of the placeholder (display bytes), one flat colour per triangle, cycling: warm and close, so it reads as one object. */
const PLACEHOLDER_PALETTE = [
  [226, 160, 66],
  [206, 138, 52],
  [238, 182, 96],
  [188, 120, 48],
] as const;
/** The placeholder's atlas is 5 x 5 texels: one per face of the icosahedron (20 of 25 used). */
const PLACEHOLDER_ATLAS = 5;

/** Orbit angle in radians, wrapped to [0, 2 pi), after `timeSec` seconds at `degPerSec` (default 20) degrees per second. */
export function orbitAngle(timeSec: number, degPerSec = ORBIT_DEG_PER_SEC): number {
  const turn = 2 * Math.PI;
  const a = THREE.MathUtils.degToRad(timeSec * degPerSec) % turn;
  return a < 0 ? a + turn : a;
}

/** Distance from which a sphere of `radius` fits the view (the narrower of the vertical and horizontal fields of view), with some margin. */
export function frameDistance(radius: number, fovDeg: number, aspect: number, margin = FRAMING_MARGIN): number {
  const r = Math.max(radius, 1e-3);
  const halfV = THREE.MathUtils.degToRad(fovDeg) / 2;
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const half = a >= 1 ? halfV : Math.atan(Math.tan(halfV) * a);
  return (r * margin) / Math.sin(half);
}

/** Camera position on the orbit: `distance` from `centre`, `angle` around the Y axis (0 = in front, on +z), `elevation` radians above the horizon. */
export function orbitPosition(
  centre: { x: number; y: number; z: number },
  distance: number,
  angle: number,
  elevation: number,
): { x: number; y: number; z: number } {
  const flat = distance * Math.cos(elevation);
  return {
    x: centre.x + flat * Math.sin(angle),
    y: centre.y + distance * Math.sin(elevation),
    z: centre.z + flat * Math.cos(angle),
  };
}

/**
 * Snap rows for a view `viewH` low-res rows tall, so that a snap cell is as many low-res pixels as in the full view
 * (`lowH` rows tall). A smaller view gets proportionally fewer rows.
 */
export function scaledSnapRows(snapRows: number, viewH: number, lowH: number): number {
  if (!(viewH > 0) || !(lowH > 0)) return snapRows;
  return Math.max(1, Math.round((snapRows * viewH) / lowH));
}

/**
 * The 3D model view: a scene with a dark flat background and a camera that orbits the model around the Y axis, framed from
 * the model's bounding radius. It draws into the pipeline's low-res target as a {@link PipelineView} (see `view()`), so it is
 * snapped, dithered and quantised like everything else, and is shown either full size or in the inset.
 *
 * Until a real model is set a flat-coloured PS1 icosahedron stands in. The materials of the model that are `Ps1Material`s
 * get the look parts every frame through {@link sync}, the same way the face mesh's material does.
 */
export class ModelView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(MODEL_FOV_DEG, 1, 0.1, 100);
  /**
   * Run (with the frame time in ms) at the start of {@link update}, only while the model view is being drawn: where a real
   * model animates itself (head pose, blend shapes...).
   */
  readonly frameHooks: Array<(timeMs: number) => void> = [];

  private readonly background = new THREE.Color().setRGB(
    MODEL_BACKGROUND_RGB[0] / 255,
    MODEL_BACKGROUND_RGB[1] / 255,
    MODEL_BACKGROUND_RGB[2] / 255,
    THREE.LinearSRGBColorSpace,
  );
  private readonly pipelineView: PipelineView;
  private readonly centre = new THREE.Vector3();
  private readonly viewVector = new THREE.Vector2();
  private radius = 1;
  private materials: Ps1Material[] = [];
  private current: THREE.Object3D;
  private placeholder: { object: THREE.Mesh; atlas: THREE.DataTexture } | null = null;

  constructor() {
    this.pipelineView = { scene: this.scene, camera: this.camera, rect: 'full', fit: 'rect', clear: this.background };
    this.current = this.createPlaceholder();
    this.scene.add(this.current);
    this.collectMaterials();
    this.frameModel();
  }

  /** True while the stand-in is shown (no model set yet). */
  get isPlaceholder(): boolean {
    return this.placeholder !== null;
  }

  /** The object currently shown (the placeholder or the model). */
  get model(): THREE.Object3D {
    return this.current;
  }

  /**
   * Show `object3d` (replacing the placeholder or the previous model, which is removed from the scene but not disposed: the
   * caller owns it). `radius` is its bounding radius around its bounding-box centre, which the camera orbits and frames. Call
   * again after moving or re-sizing the object. `centre` (world space) overrides the bounding-box centre as the point the camera
   * orbits and frames: pass it for a model that turns about a pivot of its own (the head), so it stays put in the view.
   */
  setModel(object3d: THREE.Object3D, radius: number, centre?: THREE.Vector3): void {
    this.scene.remove(this.current);
    this.disposePlaceholder();
    this.current = object3d;
    this.radius = radius;
    this.scene.add(object3d);
    this.collectMaterials();
    this.frameModel(radius, centre);
  }

  /** The pipeline view for this scene: pass it to `Ps1Pipeline.setViews`. The returned object is reused; `rect` is set here. */
  view(rect: Rect | 'full'): PipelineView {
    this.pipelineView.rect = rect;
    return this.pipelineView;
  }

  /** Move the orbiting camera for frame time `timeMs` (ms) and a view of the given aspect (width / height). */
  update(timeMs: number, aspect: number): void {
    for (const hook of this.frameHooks) hook(timeMs);
    const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
    const cam = this.camera;
    cam.aspect = a;
    const distance = frameDistance(this.radius, MODEL_FOV_DEG, a);
    cam.near = Math.max(distance - this.radius * 2, distance * 0.05);
    cam.far = distance + this.radius * 3;
    cam.updateProjectionMatrix();
    const p = orbitPosition(this.centre, distance, orbitAngle(timeMs / 1000), ELEVATION);
    cam.position.set(p.x, p.y, p.z);
    cam.lookAt(this.centre);
    cam.updateMatrixWorld();
  }

  /**
   * Give the model's PS1 materials the look: snap, snap grid and affine from `parts`. `lowSize` is the low-res target and
   * `viewSize` the size in low-res pixels of the view the model is drawn in (the whole target, or the inset's square); the snap
   * grid scales with it so a snap cell is the same number of low-res pixels either way.
   */
  sync(parts: PsxParts, lowSize: THREE.Vector2, viewSize: { w: number; h: number }): void {
    const rows = scaledSnapRows(parts.snapRows, viewSize.h, lowSize.y);
    this.viewVector.set(viewSize.w, viewSize.h);
    for (const m of this.materials) m.sync({ ...parts, snapRows: rows }, this.viewVector);
  }

  dispose(): void {
    this.scene.remove(this.current);
    this.disposePlaceholder();
  }

  private createPlaceholder(): THREE.Object3D {
    const n = PLACEHOLDER_ATLAS;
    const texels = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) texels.set([...PLACEHOLDER_PALETTE[i % PLACEHOLDER_PALETTE.length]!, 255], i * 4);
    const atlas = new THREE.DataTexture(texels, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
    atlas.colorSpace = THREE.NoColorSpace;
    atlas.minFilter = THREE.NearestFilter;
    atlas.magFilter = THREE.NearestFilter;
    atlas.generateMipmaps = false;
    atlas.needsUpdate = true;
    const material = new Ps1Material();
    material.setAtlas(atlas, n);
    material.setFlat(true);
    // Non-indexed: every triangle has its own three vertices, all pointing at the middle of one atlas texel (a solid colour per face).
    const geometry = new THREE.IcosahedronGeometry(1, 0);
    const uv = geometry.getAttribute('uv');
    for (let tri = 0; tri < uv.count / 3; tri++) {
      for (let k = 0; k < 3; k++) uv.setXY(tri * 3 + k, ((tri % n) + 0.5) / n, (Math.floor(tri / n) + 0.5) / n);
    }
    uv.needsUpdate = true;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    this.placeholder = { object: mesh, atlas };
    this.radius = 1;
    return mesh;
  }

  private disposePlaceholder(): void {
    const ph = this.placeholder;
    if (!ph) return;
    ph.object.geometry.dispose();
    (ph.object.material as Ps1Material).dispose();
    ph.atlas.dispose();
    this.placeholder = null;
  }

  private collectMaterials(): void {
    const found = new Set<Ps1Material>();
    this.current.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m instanceof Ps1Material) found.add(m);
    });
    this.materials = [...found];
  }

  /** Orbit around `centre`, or else the bounding-box centre of the current object. */
  private frameModel(radius = this.radius, centre?: THREE.Vector3): void {
    this.radius = radius;
    this.current.updateMatrixWorld(true);
    if (centre) {
      this.centre.copy(centre);
      return;
    }
    const box = new THREE.Box3().setFromObject(this.current);
    if (box.isEmpty()) this.centre.setFromMatrixPosition(this.current.matrixWorld);
    else box.getCenter(this.centre);
  }
}
