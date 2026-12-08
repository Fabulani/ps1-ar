/**
 * Identifies "which video frame is on screen" so detection never runs twice on the same frame.
 *
 * Preferred: requestVideoFrameCallback's `presentedFrames` (exact; Chrome 83+, Safari 15.4+, Firefox 132+).
 * Fallback: `currentTime` (changes when the decoder advances; not exact on browsers that interpolate it).
 */
export interface VideoLike {
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  requestVideoFrameCallback?(cb: (now: number, metadata: { presentedFrames: number }) => void): number;
  cancelVideoFrameCallback?(handle: number): void;
}

export class VideoFrameClock {
  private frames = -1;
  private handle: number | null = null;
  private disposed = false;
  private readonly usesCallback: boolean;

  constructor(private readonly video: VideoLike) {
    this.usesCallback = typeof video.requestVideoFrameCallback === 'function';
    if (this.usesCallback) this.arm();
  }

  private arm(): void {
    this.handle = this.video.requestVideoFrameCallback!((_now, meta) => {
      this.frames = meta.presentedFrames;
      this.handle = null;
      if (!this.disposed) this.arm();
    });
  }

  /** Changes whenever a new frame has been presented. */
  get id(): number {
    return this.usesCallback ? this.frames : this.video.currentTime;
  }

  /** False until the first frame is known (only possible with requestVideoFrameCallback). */
  get hasFrame(): boolean {
    return !this.usesCallback || this.frames >= 0;
  }

  dispose(): void {
    this.disposed = true;
    if (this.handle !== null) this.video.cancelVideoFrameCallback?.(this.handle);
    this.handle = null;
  }
}
