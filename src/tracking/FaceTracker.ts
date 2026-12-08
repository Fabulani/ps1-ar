import type { OneEuroParams } from './oneEuro';
import { DEFAULT_LANDMARK_SMOOTHING, OneEuroFilterArray } from './oneEuro';
import { TrackingScheduler } from './cadence';
import { VideoFrameClock, type VideoLike } from './videoFrameClock';

export type Delegate = 'GPU' | 'CPU';

/** Face-mesh (468) + iris (10) landmarks. */
export const LANDMARK_COUNT = 478;

/** The subset of MediaPipe's FaceLandmarkerResult that the tracker reads (also what tests fake). */
export interface DetectionResult {
  faceLandmarks: ReadonlyArray<ReadonlyArray<{ x: number; y: number; z: number }>>;
  facialTransformationMatrixes?: ReadonlyArray<{ rows: number; columns: number; data: number[] }>;
}

export interface LandmarkerLike {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): DetectionResult;
  close(): void;
}

export type LandmarkerFactory = (delegate: Delegate) => Promise<LandmarkerLike>;

export interface AssetPaths {
  /** Directory holding vision_wasm_internal.js/.wasm. */
  wasmPath: string;
  /** URL of face_landmarker.task. */
  modelPath: string;
}

/** Where scripts/fetch-mediapipe-assets.mjs puts the files, honouring Vite's `base` (e.g. /ps1-ar/). */
export function defaultAssetPaths(base: string = import.meta.env.BASE_URL): AssetPaths {
  const b = base.endsWith('/') ? base : `${base}/`;
  return { wasmPath: `${b}mediapipe/wasm`, modelPath: `${b}mediapipe/face_landmarker.task` };
}

export interface DetectionInfo {
  /** CPU time of detectForVideo in ms (main-thread blocking time). */
  durationMs: number;
  hadFace: boolean;
  /** `nowMs` passed to update(). */
  timestampMs: number;
}

export interface FaceTrackerConfig {
  /** Target detections per second (default 30). */
  hz?: number;
  /** Skip the GPU delegate entirely. */
  forceCpu?: boolean;
  /** One Euro parameters, or false to disable smoothing. Default: conservative smoothing. */
  smoothing?: OneEuroParams | false;
  /** No face for this long => `lost` (default 300 ms). */
  lostAfterMs?: number;
  assets?: AssetPaths;
  /** Called after every detection; use it to feed a perf overlay. */
  onDetection?: (info: DetectionInfo) => void;
  /** Override landmarker creation (tests). */
  createLandmarker?: LandmarkerFactory;
  /** Millisecond clock used to time detections (default performance.now). */
  clock?: () => number;
}

export interface TrackedFace {
  /** 478 x (x, y, z): x, y normalised to the video image (0..1, y down), z on a similar scale, smaller = closer.
   *  The buffer is reused for every detection: copy it if you need to keep a past result. */
  readonly landmarks: Float32Array;
  /** Face-to-camera transform, 16 floats column-major (works with THREE.Matrix4.fromArray), or null if absent. */
  readonly matrix: Float32Array | null;
  /** Aspect (width / height) of the video frame that produced the landmarks; y is normalised to the height, x to the width. */
  aspect: number;
  /** `nowMs` of the update() that produced the current values. */
  timestampMs: number;
}

export type UpdateOutcome = 'detected' | 'no-face' | 'no-new-frame' | 'throttled' | 'not-ready' | 'error';

export interface TrackerStats {
  delegate: Delegate;
  detections: number;
  withFace: number;
  skippedNoFrame: number;
  skippedThrottle: number;
  errors: number;
  /** Duration of the last detection in ms. */
  lastMs: number;
  /** Mean / max over the last {@link STATS_WINDOW} detections. */
  avgMs: number;
  maxMs: number;
}

export const STATS_WINDOW = 60;

async function createMediaPipeLandmarker(assets: AssetPaths, delegate: Delegate): Promise<LandmarkerLike> {
  // Dynamic import: keeps the ~150 kB bundle out of the main chunk and out of unit tests.
  const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision');
  const vision = await FilesetResolver.forVisionTasks(assets.wasmPath);
  return FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: assets.modelPath, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: true,
  });
}

/**
 * Wraps MediaPipe's FaceLandmarker (VIDEO mode, one face) and runs it at its own cadence, decoupled from
 * rendering: call {@link update} every rendered frame; it decides whether a detection is due. detectForVideo is
 * synchronous and blocks the main thread, so its duration is recorded in {@link stats}.
 */
export class FaceTracker {
  /** Delegate in use; changes to 'CPU' if the GPU delegate fails at runtime before its first result. */
  delegate: Delegate;
  /** Why the GPU delegate was not used, if it failed. */
  gpuError: Error | null = null;
  lastError: Error | null = null;

  private landmarker: LandmarkerLike | null;
  private readonly scheduler: TrackingScheduler;
  private readonly filter: OneEuroFilterArray | null;
  private readonly lostAfterMs: number;
  private readonly clock: () => number;
  private readonly onDetection?: (info: DetectionInfo) => void;
  private readonly makeLandmarker: LandmarkerFactory;

  private readonly landmarks = new Float32Array(LANDMARK_COUNT * 3);
  private readonly matrix = new Float32Array(16);
  private readonly current: { -readonly [K in keyof TrackedFace]: TrackedFace[K] } = { landmarks: this.landmarks, matrix: null, aspect: 1, timestampMs: 0 };
  private hasMatrix = false;

  private frameClock: { video: VideoLike; clock: VideoFrameClock } | null = null;
  private lastNowMs = -Infinity;
  private lastFaceMs: number | null = null;
  private everSucceeded = false;
  private pending: Promise<void> | null = null;
  private disposed = false;

  private readonly durations: number[] = [];
  private detections = 0;
  private withFace = 0;
  private skippedNoFrame = 0;
  private skippedThrottle = 0;
  private errors = 0;
  private lastMs = 0;

  private constructor(
    landmarker: LandmarkerLike,
    delegate: Delegate,
    gpuError: Error | null,
    makeLandmarker: LandmarkerFactory,
    private readonly forceCpu: boolean,
    config: FaceTrackerConfig,
  ) {
    this.landmarker = landmarker;
    this.delegate = delegate;
    this.gpuError = gpuError;
    this.makeLandmarker = makeLandmarker;
    this.scheduler = new TrackingScheduler({ hz: config.hz ?? 30 });
    const smoothing = config.smoothing === undefined ? DEFAULT_LANDMARK_SMOOTHING : config.smoothing;
    this.filter = smoothing ? new OneEuroFilterArray(LANDMARK_COUNT * 3, smoothing) : null;
    this.lostAfterMs = config.lostAfterMs ?? 300;
    this.clock = config.clock ?? (() => performance.now());
    this.onDetection = config.onDetection;
  }

  /** Creates the landmarker: GPU first (unless `forceCpu`), automatically falling back to CPU. */
  static async create(config: FaceTrackerConfig = {}): Promise<FaceTracker> {
    const assets = config.assets ?? defaultAssetPaths();
    const make: LandmarkerFactory = config.createLandmarker ?? ((d) => createMediaPipeLandmarker(assets, d));
    const forceCpu = config.forceCpu ?? false;
    let gpuError: Error | null = null;
    if (!forceCpu) {
      try {
        return new FaceTracker(await make('GPU'), 'GPU', null, make, forceCpu, config);
      } catch (e) {
        gpuError = e instanceof Error ? e : new Error(String(e));
      }
    }
    return new FaceTracker(await make('CPU'), 'CPU', gpuError, make, forceCpu, config);
  }

  /** The latest face, or null while lost. The object and its arrays are reused between detections. */
  get face(): TrackedFace | null {
    return this.lost ? null : this.current;
  }

  /** True until a face is seen, and again after `lostAfterMs` without one (judged at the last update()). */
  get lost(): boolean {
    return this.isLost(this.lastNowMs);
  }

  isLost(nowMs: number): boolean {
    return this.lastFaceMs === null || nowMs - this.lastFaceMs > this.lostAfterMs;
  }

  /** Age of the latest face result in ms (Infinity if none yet). */
  ageMs(nowMs: number): number {
    return this.lastFaceMs === null ? Infinity : nowMs - this.lastFaceMs;
  }

  /** Detections run so far. Unlike {@link stats} this allocates nothing, so it can be read every frame (the perf probe does). */
  get detectionCount(): number {
    return this.detections;
  }

  get stats(): TrackerStats {
    const d = this.durations;
    let sum = 0;
    let max = 0;
    for (const v of d) {
      sum += v;
      if (v > max) max = v;
    }
    return {
      delegate: this.delegate,
      detections: this.detections,
      withFace: this.withFace,
      skippedNoFrame: this.skippedNoFrame,
      skippedThrottle: this.skippedThrottle,
      errors: this.errors,
      lastMs: this.lastMs,
      avgMs: d.length ? sum / d.length : 0,
      maxMs: max,
    };
  }

  setHz(hz: number): void {
    this.scheduler.setHz(hz);
  }

  setSmoothing(params: OneEuroParams): void {
    this.filter?.setParams(params);
  }

  /** Resolves once a delegate switch (GPU to CPU after a runtime failure) has finished. */
  whenIdle(): Promise<void> {
    return this.pending ?? Promise.resolve();
  }

  /**
   * Call once per rendered frame with a monotonic ms clock (e.g. performance.now()). Runs a detection if one
   * is due for a new video frame; otherwise returns immediately.
   */
  update(video: VideoLike, nowMs: number): UpdateOutcome {
    this.lastNowMs = nowMs;
    if (this.disposed || this.pending || !this.landmarker) return 'not-ready';
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return 'not-ready';

    if (this.frameClock?.video !== video) {
      this.frameClock?.clock.dispose();
      this.frameClock = { video, clock: new VideoFrameClock(video) };
      this.scheduler.reset();
    }
    const { clock } = this.frameClock;
    if (!clock.hasFrame) {
      this.skippedNoFrame++;
      return 'no-new-frame';
    }
    const frameId = clock.id;
    const decision = this.scheduler.decide(nowMs, frameId);
    if (decision === 'no-new-frame') {
      this.skippedNoFrame++;
      return decision;
    }
    if (decision === 'throttled') {
      this.skippedThrottle++;
      return decision;
    }

    this.scheduler.markRun(nowMs, frameId);
    const timestamp = this.scheduler.nextTimestamp(nowMs);
    const t0 = this.clock();
    let res: DetectionResult;
    try {
      res = this.landmarker.detectForVideo(video as HTMLVideoElement, timestamp);
    } catch (e) {
      this.errors++;
      this.lastError = e instanceof Error ? e : new Error(String(e));
      if (this.delegate === 'GPU' && !this.everSucceeded && !this.forceCpu) this.switchToCpu(this.lastError);
      return 'error';
    }
    const durationMs = this.clock() - t0;
    this.everSucceeded = true;
    this.detections++;
    this.lastMs = durationMs;
    this.durations.push(durationMs);
    if (this.durations.length > STATS_WINDOW) this.durations.shift();

    const lm = res.faceLandmarks[0];
    const hadFace = !!lm && lm.length >= LANDMARK_COUNT;
    if (hadFace) {
      this.withFace++;
      this.current.aspect = video.videoWidth / video.videoHeight;
      this.store(lm, res.facialTransformationMatrixes?.[0], nowMs);
    }
    this.onDetection?.({ durationMs, hadFace, timestampMs: nowMs });
    return hadFace ? 'detected' : 'no-face';
  }

  private store(
    lm: ReadonlyArray<{ x: number; y: number; z: number }>,
    m: { data: number[] } | undefined,
    nowMs: number,
  ): void {
    if (this.isLost(nowMs)) this.filter?.reset(); // re-acquired: do not smear from the old position
    const out = this.landmarks;
    for (let i = 0; i < LANDMARK_COUNT; i++) {
      const p = lm[i]!;
      out[i * 3] = p.x;
      out[i * 3 + 1] = p.y;
      out[i * 3 + 2] = p.z;
    }
    this.filter?.filter(out, nowMs / 1000);
    if (m && m.data.length === 16) {
      this.matrix.set(m.data);
      this.hasMatrix = true;
    } else {
      this.hasMatrix = false;
    }
    this.current.matrix = this.hasMatrix ? this.matrix : null;
    this.current.timestampMs = nowMs;
    this.lastFaceMs = nowMs;
  }

  private switchToCpu(reason: Error): void {
    const old = this.landmarker;
    this.landmarker = null;
    this.gpuError = reason;
    this.pending = (async () => {
      try {
        old?.close();
      } catch {
        /* ignore */
      }
      try {
        this.landmarker = await this.makeLandmarker('CPU');
        this.delegate = 'CPU';
        if (this.disposed) this.dispose();
      } catch (e) {
        this.lastError = e instanceof Error ? e : new Error(String(e));
      } finally {
        this.pending = null;
      }
    })();
  }

  dispose(): void {
    this.disposed = true;
    this.frameClock?.clock.dispose();
    this.frameClock = null;
    try {
      this.landmarker?.close();
    } catch {
      /* ignore */
    }
    this.landmarker = null;
  }
}
