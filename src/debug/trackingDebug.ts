/** `window.__track`: state of the tracking debug page (debug/tracking.html), read by tests/e2e/tracking.spec.ts. */
export interface TrackingDebug {
  /** Tracker created and the video is playing. */
  ready: boolean;
  /** Delegate in use once ready. */
  delegate: 'GPU' | 'CPU' | null;
  /** Faces in the latest detection (0 or 1). */
  faces: number;
  /** Landmarks in the latest face (478), 0 if none yet. */
  landmarksCount: number;
  /** Detections run so far (with or without a face). */
  detections: number;
  /** Detections that found a face. */
  withFace: number;
  /** CPU time of the last detectForVideo, ms. */
  lastMs: number;
  avgMs: number;
  /** Video frames presented to the page so far (requestVideoFrameCallback). */
  framesPresented: number;
  /** Detections that ran on a video frame that was already processed (must stay 0). */
  duplicateRuns: number;
  /** Every landmark seen had x and y in [0, 1] and a finite z. */
  allInRange: boolean;
  /** Every transform matrix seen had the column-major affine layout (last row 0 0 0 1). */
  matrixOk: boolean;
  error: string | null;
}

declare global {
  interface Window {
    __track?: TrackingDebug;
  }
}
