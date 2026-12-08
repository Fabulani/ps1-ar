export type CameraErrorReason = 'denied' | 'no-camera' | 'busy' | 'unsupported' | 'timeout' | 'unknown';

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
  constructor(info: CameraErrorInfo, options?: ErrorOptions) {
    super(info.message, options);
    this.name = 'CameraError';
    this.reason = info.reason;
  }
}

/** Turn a getUserMedia / playback failure into a reason and a user-facing message. */
export function describeCameraError(err: unknown, env: { hasMediaDevices?: boolean } = {}): CameraErrorInfo {
  if (env.hasMediaDevices === false) {
    return {
      reason: 'unsupported',
      message: 'Camera access is not available here. Open this page over https in a current browser.',
    };
  }
  const name = err instanceof Error ? err.name : '';
  switch (name) {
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
