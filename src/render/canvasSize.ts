export const MAX_DPR = 2;

export interface DrawingSize {
  width: number;
  height: number;
  dpr: number;
}

/** Drawing-buffer size from CSS size and devicePixelRatio, with DPR clamped to MAX_DPR. */
export function computeDrawingSize(cssWidth: number, cssHeight: number, devicePixelRatio: number): DrawingSize {
  const raw = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const dpr = Math.min(raw, MAX_DPR);
  return {
    width: Math.max(1, Math.round(cssWidth * dpr)),
    height: Math.max(1, Math.round(cssHeight * dpr)),
    dpr,
  };
}
