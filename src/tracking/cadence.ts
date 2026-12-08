/**
 * Decides when face detection should run, independently of the render loop.
 * Pure (no DOM, no clocks): callers pass `now` (ms) and a frame id that changes whenever the video
 * presents a new frame (requestVideoFrameCallback `presentedFrames`, or `currentTime` as a fallback).
 */
export type Decision = 'run' | 'no-new-frame' | 'throttled';

export interface SchedulerConfig {
  /** Target detections per second (default 30). Infinity = every new video frame. */
  hz?: number;
}

/** A frame arriving this much earlier than the ideal slot still runs, so rAF jitter does not halve the rate. */
const JITTER_TOLERANCE_MS = 1;

function checkHz(hz: number): number {
  if (!(hz > 0)) throw new RangeError(`tracking hz must be > 0, got ${hz}`);
  return hz;
}

export class TrackingScheduler {
  private intervalMs: number;
  private hasRun = false;
  private lastRunMs = 0;
  private lastFrameId = NaN;
  private lastTimestamp = -Infinity;

  constructor(config: SchedulerConfig = {}) {
    this.intervalMs = 1000 / checkHz(config.hz ?? 30);
  }

  setHz(hz: number): void {
    this.intervalMs = 1000 / checkHz(hz);
  }

  /** Should detection run now? Does not change state; call {@link markRun} when it does. */
  decide(nowMs: number, frameId: number): Decision {
    if (!this.hasRun) return 'run';
    if (frameId === this.lastFrameId) return 'no-new-frame';
    const tolerance = Math.min(JITTER_TOLERANCE_MS, this.intervalMs / 4);
    const elapsed = nowMs - this.lastRunMs;
    // elapsed < 0: the caller's clock was reset or went backwards; do not stall until it catches up.
    if (elapsed >= 0 && elapsed < this.intervalMs - tolerance - 1e-6) return 'throttled';
    return 'run';
  }

  markRun(nowMs: number, frameId: number): void {
    this.hasRun = true;
    this.lastRunMs = nowMs;
    this.lastFrameId = frameId;
  }

  /**
   * Timestamp to hand to `detectForVideo`: an integer in ms, strictly greater than every earlier one
   * (MediaPipe rejects non-increasing timestamps in VIDEO mode), following `nowMs` when it advances normally.
   */
  nextTimestamp(nowMs: number): number {
    const t = Math.max(Math.floor(nowMs), this.lastTimestamp + 1);
    this.lastTimestamp = t;
    return t;
  }

  /** Forget run history (e.g. after the video source changed). Timestamps stay monotonic. */
  reset(): void {
    this.hasRun = false;
    this.lastFrameId = NaN;
  }
}
