import type { FrameSource } from './FrameSource';

/** A source that is open but not playing yet (autoplay blocked): `play()` it from a tap, or `dispose()` it. */
export type PendingSource = FrameSource & { play(): Promise<void> };

export type CameraErrorReason =
  | 'denied'
  | 'no-camera'
  | 'busy'
  | 'unsupported'
  /** No frame arrived within the start timeout. */
  | 'timeout'
  /** The video element reported an error. */
  | 'videoError'
  /** getUserMedia succeeded but play() was refused (autoplay policy): needs a tap. */
  | 'playBlocked'
  | 'unknown';

export interface CameraErrorInfo {
  reason: CameraErrorReason;
  /** Human readable text for the on-screen message. */
  message: string;
}

/** Front camera, ideal 1280x720, no audio. */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
};

export class CameraError extends Error {
  readonly reason: CameraErrorReason;
  /**
   * For 'playBlocked': the already-open source. Call `play()` on it from a user gesture
   * (a tap) to start it; call `dispose()` if it is abandoned.
   */
  readonly pending?: PendingSource;
  constructor(info: CameraErrorInfo, options?: ErrorOptions & { pending?: PendingSource }) {
    super(info.message, options);
    this.name = 'CameraError';
    this.reason = info.reason;
    if (options?.pending) this.pending = options.pending;
  }
}

/** The first camera frame did not arrive in time. */
export function startTimeoutError(): Error {
  return Object.assign(new Error('timed out waiting for the first camera frame'), { name: 'StartTimeoutError' });
}

/** The <video> element fired 'error'. */
export function videoElementError(): Error {
  return Object.assign(new Error('video element error'), { name: 'VideoElementError' });
}

/** Turn a getUserMedia / playback failure into a reason and a user-facing message. */
export function describeCameraError(
  err: unknown,
  env: { hasMediaDevices?: boolean; /** 'play' when the failure came from video.play() rather than getUserMedia. */ stage?: 'play' } = {},
): CameraErrorInfo {
  if (env.hasMediaDevices === false) {
    return {
      reason: 'unsupported',
      message: 'Camera access is not available here. Open this page over https in a current browser.',
    };
  }
  const name = err instanceof Error ? err.name : '';
  if (env.stage === 'play' && name === 'NotAllowedError') {
    return { reason: 'playBlocked', message: 'The browser needs a tap before it will show the camera.' };
  }
  switch (name) {
    case 'StartTimeoutError':
      return { reason: 'timeout', message: 'The camera did not deliver any video in time. Close other apps using it and retry.' };
    case 'VideoElementError':
      return { reason: 'videoError', message: 'The camera video could not be played. Retry, or reload the page.' };
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return {
        reason: 'denied',
        message: 'Camera permission was denied. Allow camera access for this site in your browser settings, then retry.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return { reason: 'no-camera', message: 'No camera was found on this device.' };
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return {
        reason: 'busy',
        message: 'The camera could not be started. Another app may be using it. Close it and retry.',
      };
    default: {
      const detail = err instanceof Error && err.message ? err.message : String(err);
      return { reason: 'unknown', message: `The camera could not be started (${detail}).` };
    }
  }
}
