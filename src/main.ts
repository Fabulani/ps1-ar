import { createRenderer } from './render/createRenderer';

declare global {
  interface Window {
    __ps1?: { ready: boolean; webgl2: boolean };
  }
}

const canvas = document.getElementById('app');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#app canvas not found');

const app = createRenderer(canvas);

const loop = () => {
  app.frame();
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);

window.__ps1 = { ready: true, webgl2: app.webgl2 };
