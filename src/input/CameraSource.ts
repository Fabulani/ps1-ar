import { CAMERA_CONSTRAINTS, CameraError, describeCameraError } from './cameraError';
import { mirrorFor, type Facing, type FrameSource } from './FrameSource';

const START_TIMEOUT_MS = 15_000;

function isFacing(v: unknown): v is Facing {
  return v === 'user' || v === 'environment';
}

/** getUserMedia front camera exposed as a FrameSource. Use `CameraSource.create()`. */
export class CameraSource implements FrameSource {
  readonly kind = 'camera' as const;
  readonly dynamic = false;
  /** Called if the camera stream stops (unplugged, taken over by another app, OS interruption). */
  onEnded: (() => void) | null = null;

  private constructor(
    readonly element: HTMLVideoElement,
    private readonly stream: MediaStream,
    readonly facing: Facing,
  ) {
    const [track] = stream.getVideoTracks();
    track?.addEventListener('ended', () => this.onEnded?.());
    document.addEventListener('visibilitychange', this.resume);
  }

  get width(): number {
    return this.element.videoWidth;
  }
  get height(): number {
    return this.element.videoHeight;
  }
  get mirror(): boolean {
    return mirrorFor(this.facing);
  }

  update(): void {
    // VideoTexture picks up new frames by itself.
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.resume);
    for (const t of this.stream.getTracks()) t.stop();
    this.element.srcObject = null;
    this.element.remove();
  }

  /** iOS Safari pauses video when the page is backgrounded; restart it on return. */
  private resume = (): void => {
    if (document.visibilityState === 'visible' && this.element.paused) void this.element.play().catch(() => {});
  };

  /** Throws CameraError (with `reason`) on permission denial, missing camera, timeout, etc. */
  static async create(): Promise<CameraSource> {
    const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!devices || typeof devices.getUserMedia !== 'function') {
      throw new CameraError(describeCameraError(null, { hasMediaDevices: false }));
    }

    let stream: MediaStream;
    try {
      stream = await devices.getUserMedia(CAMERA_CONSTRAINTS);
    } catch (e) {
      throw new CameraError(describeCameraError(e), { cause: e });
    }

    const video = document.createElement('video');
    // iOS Safari: playsinline (both spellings) keeps it from going fullscreen; muted is required for autoplay.
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.playsInline = true;
    video.muted = true;
    video.setAttribute('muted', '');
    video.autoplay = true;
    // iOS only decodes frames reliably for videos that are in the DOM and not display:none.
    Object.assign(video.style, {
      position: 'fixed', left: '0', top: '0', width: '1px', height: '1px',
      opacity: '0', pointerEvents: 'none', zIndex: '-1',
    });
    video.srcObject = stream;
    document.body.appendChild(video);

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out waiting for the first camera frame')), START_TIMEOUT_MS);
        const done = () => {
          if (video.videoWidth > 0) {
            clearTimeout(timer);
            resolve();
          }
        };
        video.addEventListener('loadeddata', done, { once: true });
        video.addEventListener('resize', done);
        video.addEventListener('error', () => reject(new Error('video element error')), { once: true });
        if (video.readyState >= 2) done();
      });
      await video.play();
    } catch (e) {
      for (const t of stream.getTracks()) t.stop();
      video.remove();
      throw new CameraError(describeCameraError(e), { cause: e });
    }

    const facingMode = stream.getVideoTracks()[0]?.getSettings().facingMode;
    // Some browsers/devices do not report facingMode; we asked for the front camera, so assume it.
    return new CameraSource(video, stream, isFacing(facingMode) ? facingMode : 'user');
  }
}
