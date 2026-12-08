import type { SourceKind } from './config';
import type { PsxParts } from './psx/parts';

/** Debug / test surface exposed as `window.__ps1`. */
export interface Ps1Debug {
  ready: boolean;
  webgl2: boolean;
  source: SourceKind;
  /** Low-res target size [w, h] (equals the drawing buffer when pixelate is off). */
  readonly lowRes: [number, number];
  /** Screen pixels per low-res pixel (1 when pixelate is off). */
  readonly factor: number;
  readonly parts: PsxParts;
  setParts(p: Partial<PsxParts>): void;
  /** Render a frame and read the canvas back synchronously. RGBA, bottom-left origin, base64. */
  readPixels(): { width: number; height: number; base64: string };
}

declare global {
  interface Window {
    __ps1?: Ps1Debug;
  }
}
