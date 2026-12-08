import * as THREE from 'three';
import { computeDrawingSize } from './canvasSize';

export interface AppRenderer {
  renderer: THREE.WebGLRenderer;
  webgl2: boolean;
  /** Re-fit the drawing buffer to the canvas CSS size (also runs on window resize / rotation). */
  resize(): void;
}

export function createRenderer(canvas: HTMLCanvasElement): AppRenderer {
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!context) throw new Error('WebGL2 is not supported');

  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false, alpha: false });

  const resize = () => {
    const { width, height, dpr } = computeDrawingSize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width / dpr, height / dpr, false);
  };

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  return { renderer, webgl2: renderer.capabilities.isWebGL2, resize };
}
