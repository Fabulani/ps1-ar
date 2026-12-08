import type { FaceDebug, FaceOptions } from '../debug';
import type { FrameSource } from '../input/FrameSource';
import type { Ps1Pipeline } from '../render/Ps1Pipeline';
import { DEFAULT_LANDMARK_SMOOTHING, SMOOTHING_OFF } from '../tracking/oneEuro';
import { FaceTracker, type TrackedFace } from '../tracking/FaceTracker';
import { DEFAULT_POSTERISE_LEVELS } from './atlasMath';
import { DEFAULT_ATLAS_SIZE } from './FaceAtlas';
import { DEFAULT_DEPTH_SCALE, FaceMesh } from './FaceMesh';
import { DEFAULT_FACE_DETAIL } from './ps1Face';

export const DEFAULT_TRACKING_HZ = 30;

export const DEFAULT_FACE_OPTIONS: Readonly<FaceOptions> = {
  showMesh: true,
  lighting: true,
  detail: DEFAULT_FACE_DETAIL,
  flatShading: true,
  posterise: true,
  posteriseLevels: DEFAULT_POSTERISE_LEVELS,
  atlasSize: DEFAULT_ATLAS_SIZE,
  depthScale: DEFAULT_DEPTH_SCALE,
  smoothing: true,
  trackingHz: DEFAULT_TRACKING_HZ,
};

export interface FaceRigConfig {
  /** Skip the GPU delegate (?delegate=cpu). */
  forceCpu: boolean;
  /** Starting face options on top of the defaults (a look preset's face part). */
  options?: Partial<FaceOptions>;
}

/**
 * Everything face-related in the app: the tracker (camera sources only; the pattern source has no face and is never
 * tracked), the PS1 face mesh and the user-facing options. Call {@link frame} once per rendered frame before
 * `pipeline.render`; the mesh updates itself inside the render through the pipeline's `beforeScene` hook.
 */
export class FaceRig {
  readonly options: FaceOptions = { ...DEFAULT_FACE_OPTIONS };
  readonly mesh: FaceMesh;

  private tracker: FaceTracker | null = null;
  private error: string | null = null;
  private readonly video: HTMLVideoElement | null;
  private disposed = false;
  private trackingOn = true;

  constructor(
    private readonly pipeline: Ps1Pipeline,
    source: FrameSource,
    private readonly config: FaceRigConfig,
  ) {
    Object.assign(this.options, config.options);
    this.mesh = new FaceMesh(pipeline, this.options.atlasSize, this.options.detail);
    this.applyMeshOptions();
    this.video = source.tracked && source.element instanceof HTMLVideoElement ? source.element : null;
    if (this.video) void this.startTracker();
  }

  /** Track (if a detection is due) and feed the mesh. Cheap when nothing is due. */
  frame(nowMs: number): void {
    const { tracker, video } = this;
    if (!tracker || !video || !this.trackingOn) return;
    const outcome = tracker.update(video, nowMs);
    const face = tracker.face; // null once the face has been missing for a while
    if (outcome === 'detected' && face) this.mesh.update(face.landmarks);
    else if (!face) this.mesh.clear();
  }

  set(options: Partial<FaceOptions>): void {
    const o = Object.assign(this.options, options);
    this.applyMeshOptions();
    this.tracker?.setHz(o.trackingHz);
    this.tracker?.setSmoothing(o.smoothing ? DEFAULT_LANDMARK_SMOOTHING : SMOOTHING_OFF);
  }

  private applyMeshOptions(): void {
    const o = this.options;
    const mesh = this.mesh;
    mesh.showMesh = o.showMesh;
    mesh.setLighting(o.lighting);
    mesh.setFlatShading(o.flatShading);
    mesh.setDetail(o.detail);
    mesh.setPosterise(o.posterise, o.posteriseLevels);
    mesh.setAtlasSize(o.atlasSize);
    mesh.depthScale = o.depthScale;
  }

  get debug(): FaceDebug {
    const mesh = this.mesh;
    const tracker = (): FaceTracker | null => this.tracker;
    const error = (): string | null => this.error;
    return {
      get visible() {
        return mesh.visible;
      },
      get detail() {
        return mesh.face.name;
      },
      get triangles() {
        return mesh.face.triangleCount;
      },
      get vertices() {
        return mesh.face.vertexCount;
      },
      get delegate() {
        return tracker()?.delegate ?? null;
      },
      get detections() {
        return tracker()?.stats.detections ?? 0;
      },
      get withFace() {
        return tracker()?.stats.withFace ?? 0;
      },
      get lastMs() {
        return tracker()?.stats.lastMs ?? 0;
      },
      get bakes() {
        return mesh.bakes;
      },
      get atlasSize() {
        return mesh.atlas.size;
      },
      get bounds() {
        return mesh.bounds;
      },
      get error() {
        return error();
      },
      readAtlas: () => {
        const bytes = mesh.atlas.read(this.pipeline.renderer);
        let b64 = '';
        for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { size: mesh.atlas.size, levels: mesh.atlas.levels, base64: btoa(b64) };
      },
      set: (o) => this.set(o),
    };
  }

  /** The latest tracked face (landmarks, pose matrix, aspect), or null while there is none or it was lost. Read-only; reused between detections. */
  get face(): TrackedFace | null {
    return this.tracker?.face ?? null;
  }

  /** Detections run so far (0 until the tracker exists). Allocation-free: the perf probe reads it every frame. */
  get detectionCount(): number {
    return this.tracker?.detectionCount ?? 0;
  }

  /**
   * Face tracking on or off (default on). Off: {@link frame} skips detection altogether (no detectForVideo, no mesh
   * update) and the mesh is hidden; the benchmark's "notrack" variants use it. Not a user option or part of a preset.
   */
  get trackingEnabled(): boolean {
    return this.trackingOn;
  }

  set trackingEnabled(on: boolean) {
    if (this.trackingOn === on) return;
    this.trackingOn = on;
    if (!on) this.mesh.clear();
  }

  /** Tracker statistics for a perf overlay (null until the tracker exists). */
  get stats() {
    return this.tracker?.stats ?? null;
  }

  dispose(): void {
    this.disposed = true;
    this.tracker?.dispose();
    this.tracker = null;
    this.mesh.dispose();
  }

  private async startTracker(): Promise<void> {
    try {
      const tracker = await FaceTracker.create({ forceCpu: this.config.forceCpu, hz: this.options.trackingHz });
      if (this.disposed) {
        tracker.dispose();
        return;
      }
      this.tracker = tracker;
      this.set({}); // apply the current options (Hz, smoothing)
    } catch (e) {
      // No tracking (assets missing, WASM blocked...): the app keeps showing the camera, just without the face.
      this.error = e instanceof Error ? e.message : String(e);
      console.warn('face tracking unavailable:', e);
    }
  }
}
