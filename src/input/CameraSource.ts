import { CAMERA_CONSTRAINTS, CameraError, describeCameraError, startTimeoutError, videoElementError } from './cameraError';
import { mirrorFor, type Facing, type FrameSource } from './FrameSource';

const START_TIMEOUT_MS = 15_000;

function isFacing(v: unknown): v is Facing {
  return v === 'user' || v === 'environment';
}

/** getUserMedia front camera exposed as a FrameSource. Use `CameraSource.create()`. */
export class CameraSource implements FrameSource {
  readonly kind = 'camera' as const;
  readonly tracked = true;
  readonly dynamic = false;
  /** Called if the camera stream stops (unplugged, taken over by another app, OS interruption). */
  onEnded: (() => void) | null = null;

  private readonly track: MediaStreamTrack | undefined;

  private constructor(
    readonly element: HTMLVideoElement,
    private readonly stream: MediaStream,
    readonly facing: Facing,
  ) {
    this.track = stream.getVideoTracks()[0];
    this.track?.addEventListener('ended', this.handleEnded);
    // Resume hooks: iOS pauses the video when the page is backgrounded or the tab is restored from the
    // back/forward cache, and a muted track (OS interruption) comes back with 'unmute'.
    this.track?.addEventListener('unmute', this.resume);
    document.addEventListener('visibilitychange', this.resume);
    window.addEventListener('pageshow', this.resume);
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

  /** Start playback. Call from a user gesture when create() reported 'playBlocked'. */
  play(): Promise<void> {
    return this.element.play();
  }

  dispose(): void {
    this.track?.removeEventListener('ended', this.handleEnded);
    this.track?.removeEventListener('unmute', this.resume);
    document.removeEventListener('visibilitychange', this.resume);
    window.removeEventListener('pageshow', this.resume);
    for (const t of this.stream.getTracks()) t.stop();
    this.element.srcObject = null;
    this.element.remove();
  }

  private handleEnded = (): void => {
    this.onEnded?.();
  };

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
      await waitForFirstFrame(video);
    } catch (e) {
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
      video.remove();
      throw new CameraError(describeCameraError(e), { cause: e });
    }

    const facingMode = stream.getVideoTracks()[0]?.getSettings().facingMode;
    // Some browsers/devices do not report facingMode; we asked for the front camera, so assume it.
    const source = new CameraSource(video, stream, isFacing(facingMode) ? facingMode : 'user');
    try {
      await video.play();
    } catch (e) {
      const info = describeCameraError(e, { stage: 'play' });
      if (info.reason === 'playBlocked') throw new CameraError(info, { cause: e, pending: source }); // caller retries from a tap
      source.dispose();
      throw new CameraError(info, { cause: e });
    }
    return source;
  }
}

/** Resolves once the video has a decoded frame with a size. Listeners are always removed. */
function waitForFirstFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', check);
      video.removeEventListener('resize', check);
      video.removeEventListener('error', fail);
    };
    const check = () => {
      if (video.videoWidth > 0) {
        cleanup();
        resolve();
      }
    };
    const fail = () => {
      cleanup();
      reject(videoElementError());
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(startTimeoutError());
    }, START_TIMEOUT_MS);
    video.addEventListener('loadeddata', check);
    video.addEventListener('resize', check);
    video.addEventListener('error', fail);
    if (video.readyState >= 2) check();
  });
}
