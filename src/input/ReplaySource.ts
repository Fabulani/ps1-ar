import { CameraError, type CameraErrorInfo } from './cameraError';
import { mirrorFor, type Facing, type FrameSource } from './FrameSource';
import { replayCandidates, replayNotFoundMessage } from './replayClip';

const START_TIMEOUT_MS = 15_000;

declare global {
  interface Window {
    /** The active replay source (set by ReplaySource.create); lets benchmarks call `restart()`. */
    __replay?: ReplaySource;
  }
}

/**
 * A fixed face clip played in a looping, muted <video>, used instead of the live camera so benchmarks run the same
 * input on every device. Tracked and textured exactly like the selfie camera (same element type, mirrored).
 * Use `ReplaySource.create(overrideUrl)`.
 */
export class ReplaySource implements FrameSource {
  readonly kind = 'replay' as const;
  readonly tracked = true;
  readonly dynamic = false;
  readonly facing: Facing = 'user';

  private constructor(readonly element: HTMLVideoElement) {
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

  /** Seek to the first frame and keep playing, so a benchmark run always starts from the same frame. */
  async restart(): Promise<void> {
    const v = this.element;
    if (v.currentTime !== 0) {
      await new Promise<void>((resolve) => {
        v.addEventListener('seeked', () => resolve(), { once: true });
        v.currentTime = 0;
      });
    }
    await v.play();
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.resume);
    window.removeEventListener('pageshow', this.resume);
    if (window.__replay === this) delete window.__replay;
    this.element.pause();
    this.element.removeAttribute('src');
    this.element.load();
    this.element.remove();
  }

  private resume = (): void => {
    if (document.visibilityState === 'visible' && this.element.paused) void this.element.play().catch(() => {});
  };

  /**
   * `override`: a same-origin clip URL (`?replay=`); otherwise face.webm / face.mp4 under the Vite base URL.
   * Throws CameraError: reason 'videoError' (clip missing or undecodable, friendly message), 'timeout',
   * or 'playBlocked' (with `pending`: call play() from a tap).
   */
  static async create(override: string | null = null): Promise<ReplaySource> {
    const video = document.createElement('video');
    // iOS Safari: playsinline keeps it from going fullscreen; muted is required for autoplay.
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.playsInline = true;
    video.muted = true;
    video.setAttribute('muted', '');
    video.loop = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    // iOS only decodes frames reliably for videos that are in the DOM and not display:none.
    Object.assign(video.style, {
      position: 'fixed', left: '0', top: '0', width: '1px', height: '1px',
      opacity: '0', pointerEvents: 'none', zIndex: '-1',
    });
    document.body.appendChild(video);

    const urls = replayCandidates(import.meta.env.BASE_URL, override, (t) => video.canPlayType(t));
    let loaded = false;
    let timedOut = false;
    for (const url of urls) {
      try {
        await loadClip(video, url);
        loaded = true;
        break;
      } catch (e) {
        timedOut = e instanceof Error && e.name === 'StartTimeoutError';
      }
    }
    if (!loaded) {
      video.remove();
      const first = urls[0] ?? '';
      const info: CameraErrorInfo = timedOut
        ? { reason: 'timeout', message: `The replay clip did not load in time: ${first}.` }
        : { reason: 'videoError', message: replayNotFoundMessage(urls.length > 1 ? urls.join(' or ') : first) };
      throw new CameraError(info);
    }

    const source = new ReplaySource(video);
    try {
      await video.play();
    } catch (e) {
      const blocked = e instanceof Error && e.name === 'NotAllowedError';
      if (blocked) {
        throw new CameraError({ reason: 'playBlocked', message: 'The browser needs a tap before it will play the replay clip.' }, { cause: e, pending: source });
      }
      source.dispose();
      throw new CameraError({ reason: 'videoError', message: replayNotFoundMessage(video.currentSrc || urls[0] || '') }, { cause: e });
    }
    window.__replay = source;
    return source;
  }
}

/** Sets `src` and resolves once a frame with a size is decoded; rejects on a media error or timeout. */
function loadClip(video: HTMLVideoElement, url: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', check);
      video.removeEventListener('resize', check);
      video.removeEventListener('error', fail);
    };
    const check = () => {
      if (video.videoWidth > 0 && video.readyState >= 2) {
        cleanup();
        resolve();
      }
    };
    const fail = () => {
      cleanup();
      reject(Object.assign(new Error(`replay clip failed to load: ${url}`), { name: 'VideoElementError' }));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(Object.assign(new Error('timed out loading the replay clip'), { name: 'StartTimeoutError' }));
    }, START_TIMEOUT_MS);
    video.addEventListener('loadeddata', check);
    video.addEventListener('resize', check);
    video.addEventListener('error', fail);
    video.src = url;
    video.load();
  });
}
