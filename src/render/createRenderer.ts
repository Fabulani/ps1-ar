import * as THREE from 'three';
import { computeDrawingSize, type DrawingSize } from './canvasSize';

export interface AppRenderer {
  renderer: THREE.WebGLRenderer;
  webgl2: boolean;
  /** Re-fit the drawing buffer to the canvas CSS size (also runs on window resize / rotation). */
  resize(): void;
}

/**
 * Size the drawing buffer to exactly computeDrawingSize. Pixel ratio stays 1 and the size is given
 * in device pixels (updateStyle false: CSS size comes from the stylesheet), because three computes
 * floor(size * pixelRatio) and a fractional ratio (1.1, 1.33, 1.8) can land one pixel short.
 */
export function applyDrawingSize(
  renderer: Pick<THREE.WebGLRenderer, 'setPixelRatio' | 'setSize'>,
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): DrawingSize {
  const size = computeDrawingSize(cssWidth, cssHeight, devicePixelRatio);
  renderer.setPixelRatio(1);
  renderer.setSize(size.width, size.height, false);
  return size;
}

/** Thrown when the browser cannot give us a WebGL2 context. */
export class WebGl2UnavailableError extends Error {
  constructor() {
    super('WebGL2 is not supported');
    this.name = 'WebGl2UnavailableError';
  }
}

export function createRenderer(canvas: HTMLCanvasElement): AppRenderer {
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!context) throw new WebGl2UnavailableError();

  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false, alpha: false });

  const resize = () => {
    applyDrawingSize(renderer, canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
  };

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  return { renderer, webgl2: renderer.capabilities.isWebGL2, resize };
}
