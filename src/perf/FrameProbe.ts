import { RollingStats } from './RollingStats';

/** One rendered frame. */
export interface FrameRecord {
  /** Frame number (the number of record() calls before this one). */
  index: number;
  /** requestAnimationFrame timestamp in ms. */
  t: number;
  /** Time since the previous frame in ms. */
  frameMs: number;
  /** Main-thread time of the tracking step (detection, landmark filtering, mesh update), only on frames where a detection ran. */
  trackMs: number | null;
  /** CPU time spent in pipeline.render (command submission). */
  renderCpuMs: number;
  /** GPU time of pipeline.render from the timer query; arrives a few frames late (null until then, and always null in cpu mode). */
  gpuMs: number | null;
  /** A detection ran this frame (equivalent to trackMs !== null). */
  detected: boolean;
  /** frameMs > 1.5 x the rolling median frame time. */
  dropped: boolean;
}

export interface Percentiles {
  p50: number;
  p95: number;
  count: number;
}

/** Current statistics over the rolling window (NaN where there is no sample). */
export interface PerfSnapshot {
  frame: Percentiles;
  track: Percentiles;
  renderCpu: Percentiles;
  gpu: Percentiles;
  /** 1000 / mean frame time. */
  fps: number;
  /** Detections per second over the window. */
  trackingFps: number;
  /** Dropped frames inside the window. */
  drops: number;
  /** Dropped frames since the last reset. */
  dropsTotal: number;
  /** Frames in the window. */
  frames: number;
}

export interface FrameProbeOptions {
  /** Frames in the rolling window (default 300). */
  capacity?: number;
}

/** A frame is dropped when it takes longer than this many times the rolling median. */
export const DROP_FACTOR = 1.5;
/** Frames needed before drops are judged. */
const BASELINE_MIN_FRAMES = 5;
/** The median baseline is refreshed every this many frames (a sort per frame would be the biggest cost of the probe). */
const BASELINE_REFRESH = 8;
const GPU_MEMORY = 16;

function percentiles(s: RollingStats): Percentiles {
  return { p50: s.p50(), p95: s.p95(), count: s.count };
}

/**
 * Per-frame performance records and rolling statistics. Call {@link record} once per frame after rendering. Cost per
 * frame: one record object, a few ring writes and, every 8th frame, one sort of the window.
 */
export class FrameProbe {
  private readonly frameStats: RollingStats;
  private readonly trackStats: RollingStats;
  private readonly renderStats: RollingStats;
  private readonly gpuStats: RollingStats;
  private readonly capacity: number;
  private readonly detectedRing: Uint8Array;
  private readonly droppedRing: Uint8Array;
  private head = 0;
  private windowFrames = 0;
  private detectedInWindow = 0;
  private droppedInWindow = 0;
  private total = 0;
  private lastT = Number.NaN;
  private calls = 0;
  private baselineMs = Number.NaN;
  private sinceBaseline = 0;
  private readonly recent: Array<FrameRecord | null> = new Array<FrameRecord | null>(GPU_MEMORY).fill(null);

  constructor(options: FrameProbeOptions = {}) {
    this.capacity = options.capacity ?? 300;
    this.frameStats = new RollingStats(this.capacity);
    this.trackStats = new RollingStats(this.capacity);
    this.renderStats = new RollingStats(this.capacity);
    this.gpuStats = new RollingStats(this.capacity);
    this.detectedRing = new Uint8Array(this.capacity);
    this.droppedRing = new Uint8Array(this.capacity);
  }

  /** The index the next record() call will get: tag GPU timer queries with it. */
  get nextIndex(): number {
    return this.calls;
  }

  /** Dropped frames since construction or the last reset. */
  get dropsTotal(): number {
    return this.total;
  }

  /**
   * Record a finished frame. `t` is the rAF timestamp; `trackMs` is the tracking step's time if a detection ran this frame,
   * else null. Returns null for the very first frame (no frame time yet).
   */
  record(t: number, trackMs: number | null, renderCpuMs: number): FrameRecord | null {
    const index = this.calls++;
    const prev = this.lastT;
    this.lastT = t;
    if (Number.isNaN(prev)) return null;
    const frameMs = t - prev;

    if (this.frameStats.count >= BASELINE_MIN_FRAMES && (Number.isNaN(this.baselineMs) || ++this.sinceBaseline >= BASELINE_REFRESH)) {
      this.baselineMs = this.frameStats.p50();
      this.sinceBaseline = 0;
    }
    const dropped = frameMs > DROP_FACTOR * this.baselineMs;
    const detected = trackMs !== null;
    const rec: FrameRecord = { index, t, frameMs, trackMs, renderCpuMs, gpuMs: null, detected, dropped };

    this.frameStats.push(frameMs);
    this.renderStats.push(renderCpuMs);
    if (trackMs !== null) this.trackStats.push(trackMs);

    // window counters for detections and drops
    const slot = this.head;
    if (this.windowFrames === this.capacity) {
      this.detectedInWindow -= this.detectedRing[slot]!;
      this.droppedInWindow -= this.droppedRing[slot]!;
    } else {
      this.windowFrames++;
    }
    this.detectedRing[slot] = detected ? 1 : 0;
    this.droppedRing[slot] = dropped ? 1 : 0;
    if (detected) this.detectedInWindow++;
    if (dropped) {
      this.droppedInWindow++;
      this.total++;
    }
    this.head = (slot + 1) % this.capacity;

    this.recent[index % GPU_MEMORY] = rec;
    return rec;
  }

  /** A GPU timer result for frame `index`, arriving late: attach it to that frame's record and the statistics. */
  setGpu(index: number, ms: number): void {
    const rec = this.recent[index % GPU_MEMORY];
    if (!rec || rec.index !== index) return;
    rec.gpuMs = ms;
    this.gpuStats.push(ms);
  }

  snapshot(): PerfSnapshot {
    const sumMs = this.frameStats.sum();
    const n = this.frameStats.count;
    return {
      frame: percentiles(this.frameStats),
      track: percentiles(this.trackStats),
      renderCpu: percentiles(this.renderStats),
      gpu: percentiles(this.gpuStats),
      fps: n === 0 ? Number.NaN : (1000 * n) / sumMs,
      trackingFps: n === 0 ? Number.NaN : (1000 * this.detectedInWindow) / sumMs,
      drops: this.droppedInWindow,
      dropsTotal: this.total,
      frames: this.windowFrames,
    };
  }

  /** Forget the statistics (a new variant starts clean). The frame clock is kept, so the next frame still has a frame time. */
  reset(): void {
    this.frameStats.clear();
    this.trackStats.clear();
    this.renderStats.clear();
    this.gpuStats.clear();
    this.detectedRing.fill(0);
    this.droppedRing.fill(0);
    this.head = 0;
    this.windowFrames = 0;
    this.detectedInWindow = 0;
    this.droppedInWindow = 0;
    this.total = 0;
    this.baselineMs = Number.NaN;
    this.sinceBaseline = 0;
  }
}
