import * as THREE from 'three';
import { computeDrawingSize } from './canvasSize';

export interface AppRenderer {
  renderer: THREE.WebGLRenderer;
  webgl2: boolean;
  resize(): void;
  frame(): void;
}

export function createRenderer(canvas: HTMLCanvasElement, clearColor = 0x101018): AppRenderer {
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!context) throw new Error('WebGL2 is not supported');

  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false, alpha: false });
  renderer.setClearColor(clearColor, 1);

  const resize = () => {
    const { width, height, dpr } = computeDrawingSize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width / dpr, height / dpr, false);
  };
  const frame = () => renderer.clear();

  resize();
  window.addEventListener('resize', resize);

  return { renderer, webgl2: renderer.capabilities.isWebGL2, resize, frame };
}
