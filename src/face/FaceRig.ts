import type { FaceDebug, FaceOptions } from '../debug';
import type { FrameSource } from '../input/FrameSource';
import type { Ps1Pipeline } from '../render/Ps1Pipeline';
import { DEFAULT_LANDMARK_SMOOTHING, SMOOTHING_OFF } from '../tracking/oneEuro';
import { FaceTracker } from '../tracking/FaceTracker';
import { DEFAULT_ATLAS_SIZE } from './FaceAtlas';
import { DEFAULT_DEPTH_SCALE, FaceMesh } from './FaceMesh';
import { PS1_FACE } from './ps1Face';

export const DEFAULT_TRACKING_HZ = 30;

export const DEFAULT_FACE_OPTIONS: Readonly<FaceOptions> = {
  showMesh: true,
  lighting: true,
  atlasSize: DEFAULT_ATLAS_SIZE,
  depthScale: DEFAULT_DEPTH_SCALE,
  smoothing: true,
  trackingHz: DEFAULT_TRACKING_HZ,
};

export interface FaceRigConfig {
  /** Skip the GPU delegate (?delegate=cpu). */
  forceCpu: boolean;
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

  constructor(
    pipeline: Ps1Pipeline,
    source: FrameSource,
    private readonly config: FaceRigConfig,
  ) {
    this.mesh = new FaceMesh(pipeline, this.options.atlasSize);
    this.video = source.kind === 'camera' && source.element instanceof HTMLVideoElement ? source.element : null;
    if (this.video) void this.startTracker();
  }

  /** Track (if a detection is due) and feed the mesh. Cheap when nothing is due. */
  frame(nowMs: number): void {
    const { tracker, video } = this;
    if (!tracker || !video) return;
    const outcome = tracker.update(video, nowMs);
    const face = tracker.face; // null once the face has been missing for a while
    if (outcome === 'detected' && face) this.mesh.update(face.landmarks);
    else if (!face) this.mesh.clear();
  }

  set(options: Partial<FaceOptions>): void {
    const o = Object.assign(this.options, options);
    this.mesh.showMesh = o.showMesh;
    this.mesh.setLighting(o.lighting);
    this.mesh.setAtlasSize(o.atlasSize);
    this.mesh.depthScale = o.depthScale;
    this.tracker?.setHz(o.trackingHz);
    this.tracker?.setSmoothing(o.smoothing ? DEFAULT_LANDMARK_SMOOTHING : SMOOTHING_OFF);
  }

  get debug(): FaceDebug {
    const mesh = this.mesh;
    const tracker = (): FaceTracker | null => this.tracker;
    const error = (): string | null => this.error;
    return {
      get visible() {
        return mesh.visible;
      },
      triangles: PS1_FACE.triangleCount,
      vertices: PS1_FACE.vertexCount,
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
      set: (o) => this.set(o),
    };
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
