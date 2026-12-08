import './debug';
import { parseConfig } from './config';
import { CameraSource } from './input/CameraSource';
import { CameraError, describeCameraError } from './input/cameraError';
import type { FrameSource } from './input/FrameSource';
import { PatternSource } from './input/PatternSource';
import { createRenderer } from './render/createRenderer';
import { Ps1Pipeline } from './render/Ps1Pipeline';
import type { PsxParts } from './psx/parts';
import { createControls } from './ui/Controls';
import { hideStatus, showStatus } from './ui/status';

const canvas = document.getElementById('app');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#app canvas not found');

const config = parseConfig(window.location.search);
const app = createRenderer(canvas);

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function openSource(): Promise<FrameSource> {
  return config.source === 'pattern' ? new PatternSource(config.pattern, config.grey) : CameraSource.create();
}

async function start(): Promise<void> {
  hideStatus();
  let source: FrameSource;
  try {
    source = await openSource();
  } catch (e) {
    const message = (e instanceof CameraError ? e : new CameraError(describeCameraError(e))).message;
    showStatus(message, { label: 'Retry', run: () => void start() });
    return;
  }
  if (source instanceof CameraSource) {
    source.onEnded = () => showStatus('The camera stopped. Reload to try again.', { label: 'Reload', run: () => window.location.reload() });
  }

  const pipeline = new Ps1Pipeline(app.renderer, source, config.parts);
  const controls = createControls({
    parts: config.parts,
    preset: config.presetName,
    onChange: (parts) => pipeline.setParts(parts),
  });

  const loop = (t: number) => {
    pipeline.render(t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  window.__ps1 = {
    ready: true,
    webgl2: app.webgl2,
    source: config.source,
    get lowRes(): [number, number] {
      return [pipeline.lowResSize.x, pipeline.lowResSize.y];
    },
    get factor() {
      return pipeline.factor;
    },
    get parts() {
      return { ...pipeline.parts };
    },
    setParts(p: Partial<PsxParts>) {
      controls.set({ ...pipeline.parts, ...p }, 'CUSTOM');
    },
    readPixels() {
      pipeline.render(performance.now());
      const gl = app.renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return { width: w, height: h, base64: bytesToBase64(buf) };
    },
  };
}

void start();
