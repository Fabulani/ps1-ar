/**
 * Layout of the model-view inset and the viewports the pipeline draws views into. Pure maths, no three.js.
 *
 * Two coordinate systems meet here:
 *  - low-res pixels: the pipeline's render target; the origin is the BOTTOM-left (GL convention, like the screen pass's
 *    gl_FragCoord and every viewport / scissor call);
 *  - CSS pixels of the canvas: the origin is the TOP-left (pointer events).
 * The screen pass maps gl_FragCoord / factor to a low-res cell, so cell (0, 0) sits at the canvas' bottom-left corner. When
 * the canvas is not a multiple of the factor the target overhangs the canvas at the top and right; `cell` (css pixels per
 * cell) carries that, and the css rect is measured from the canvas bottom.
 */
export interface Size {
  w: number;
  h: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Which of the two pictures fills the main view; the other one is in the inset. */
export type ViewName = 'camera' | 'model';

export const INSET_FRACTION = 0.35;
/** Gap between the inset and the target's top and right edges, in low-res pixels. */
export const INSET_MARGIN = 2;
/** Width of the light frame drawn inside the inset rect, in low-res pixels. */
export const INSET_BORDER = 1;

export interface InsetLayout {
  /** The whole inset (frame included), low-res pixels, bottom-left origin. */
  readonly low: Rect;
  /** The picture inside the frame, low-res pixels, bottom-left origin. */
  readonly content: Rect;
  /** The whole inset in css pixels of the canvas, top-left origin. */
  readonly css: Rect;
  /** Does a pointer position (css pixels relative to the canvas' top-left) land in the inset? Left/top edges count, right/bottom do not. */
  hitTest(cssX: number, cssY: number): boolean;
}

/**
 * The inset: a square of round(0.35 * min(w, h)) low-res pixels in the top right corner, INSET_MARGIN pixels from the edges.
 * @param low size of the low-res target
 * @param css size of the canvas in css pixels
 * @param cell css pixels per low-res cell on each axis (default: css / low, right when the target covers the canvas exactly)
 */
export function computeInset(low: Size, css: Size, cell: Size = { w: css.w / low.w, h: css.h / low.h }): InsetLayout {
  const short = Math.min(low.w, low.h);
  const side = Math.min(short, Math.max(2 * INSET_BORDER + 1, Math.round(INSET_FRACTION * short)));
  const rect: Rect = {
    x: Math.max(0, low.w - INSET_MARGIN - side),
    y: Math.max(0, low.h - INSET_MARGIN - side),
    w: side,
    h: side,
  };
  const inner = Math.max(1, side - 2 * INSET_BORDER);
  const b = Math.min(INSET_BORDER, Math.floor((side - inner) / 2));
  const content: Rect = { x: rect.x + b, y: rect.y + b, w: inner, h: inner };
  const cssRect: Rect = {
    x: rect.x * cell.w,
    y: css.h - (rect.y + rect.h) * cell.h,
    w: rect.w * cell.w,
    h: rect.h * cell.h,
  };
  return {
    low: rect,
    content,
    css: cssRect,
    hitTest: (x, y) => x >= cssRect.x && x < cssRect.x + cssRect.w && y >= cssRect.y && y < cssRect.y + cssRect.h,
  };
}

/**
 * How a view's picture is placed in its rect.
 *  - 'rect': the viewport is the rect and the camera's aspect is the rect's (a view built for the rect, like the model).
 *  - 'cover': a viewport the size of the whole target, scaled to cover the rect and centred on it, scissored to the rect, and
 *    the camera keeps the aspect of the whole target. The camera picture (video + face mesh, placed for the full target) then
 *    shows as a centre crop with everything still aligned.
 */
export type ViewFit = 'rect' | 'cover';

export interface ViewPlan {
  viewport: Rect;
  /** null: no scissor test (the whole target). */
  scissor: Rect | null;
  /** Aspect the view's camera must have. */
  aspect: number;
}

export function planView(rect: Rect | 'full', fit: ViewFit, low: Size): ViewPlan {
  if (rect === 'full') return { viewport: { x: 0, y: 0, w: low.w, h: low.h }, scissor: null, aspect: low.w / low.h };
  if (fit === 'rect') return { viewport: { ...rect }, scissor: { ...rect }, aspect: rect.w / rect.h };
  const k = Math.max(rect.w / low.w, rect.h / low.h);
  const w = Math.ceil(low.w * k - 1e-9);
  const h = Math.ceil(low.h * k - 1e-9);
  return {
    viewport: { x: Math.round(rect.x + rect.w / 2 - w / 2), y: Math.round(rect.y + rect.h / 2 - h / 2), w, h },
    scissor: { ...rect },
    aspect: low.w / low.h,
  };
}

export function swapView(view: ViewName): ViewName {
  return view === 'camera' ? 'model' : 'camera';
}

/** `?view=camera|model` (case-insensitive); anything else is undecided. */
export function viewFromParam(raw: string | null): ViewName | null {
  switch ((raw ?? '').toLowerCase()) {
    case 'camera':
      return 'camera';
    case 'model':
      return 'model';
    default:
      return null;
  }
}
