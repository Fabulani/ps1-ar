import './debug';
import type { Ps1Debug } from './debug';
import { parseConfig } from './config';
import { CameraSource } from './input/CameraSource';
import { CameraError, describeCameraError } from './input/cameraError';
import type { FrameSource } from './input/FrameSource';
import { PatternSource } from './input/PatternSource';
import { createRenderer, WebGl2UnavailableError, type AppRenderer } from './render/createRenderer';
import type { VideoFit } from './render/coverFit';
import { Ps1Pipeline } from './render/Ps1Pipeline';
import { FaceRig } from './face/FaceRig';
import type { PsxParts } from './psx/parts';
import { PRESETS, type PresetName } from './psx/presets';
import { createControls } from './ui/Controls';
import { addFaceControls } from './ui/faceControls';
import { hideStatus, showStatus } from './ui/status';

const canvas = document.getElementById('app');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#app canvas not found');

const config = parseConfig(window.location.search);
/** ?mirror=1 mirrors the pattern source like the selfie camera (test hook for the mirror path). */
const patternMirror = new URLSearchParams(window.location.search).get('mirror') === '1';

const NO_WEBGL2_MESSAGE =
  'This needs WebGL2, which this browser or device does not support. Try a current version of Safari, Chrome or Firefox.';
const RENDER_ERROR_MESSAGE = 'A rendering error stopped the display (graphics problem). Reload the page to try again.';
const reload = { label: 'Reload', run: () => window.location.reload() };

let app: AppRenderer | null = null;
try {
  app = createRenderer(canvas);
} catch (e) {
  console.error(e);
  showStatus(e instanceof WebGl2UnavailableError ? NO_WEBGL2_MESSAGE : RENDER_ERROR_MESSAGE, reload);
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function openSource(): Promise<FrameSource> {
  return config.source === 'pattern'
    ? new PatternSource(config.pattern, config.grey, 640, 480, patternMirror)
    : CameraSource.create();
}

async function start(): Promise<void> {
  if (!app) return;
  hideStatus();
  let source: FrameSource;
  try {
    source = await openSource();
  } catch (e) {
    const err = e instanceof CameraError ? e : new CameraError(describeCameraError(e));
    const pending = err.pending;
    if (err.reason === 'playBlocked' && pending) {
      // play() must run inside the tap's own event handler for the browser to allow it.
      showStatus(err.message, {
        label: 'Tap to start',
        run: () => {
          pending.play().then(
            () => run(pending),
            (playError: unknown) => {
              pending.dispose();
              showStatus(new CameraError(describeCameraError(playError)).message, { label: 'Retry', run: () => void start() });
            },
          );
        },
      });
      return;
    }
    showStatus(err.message, { label: 'Retry', run: () => void start() });
    return;
  }
  run(source);
}

function run(source: FrameSource): void {
  if (!app) return;
  const { renderer, webgl2 } = app;
  hideStatus();
  if (source instanceof CameraSource) {
    source.onEnded = () => showStatus('The camera stopped. Reload to try again.', reload);
  }

  let pipeline: Ps1Pipeline;
  let faceRig: FaceRig | null = null;
  let failed = false;
  const fail = (e: unknown): void => {
    if (failed) return;
    failed = true;
    console.error(e);
    showStatus(RENDER_ERROR_MESSAGE, reload);
    try {
      faceRig?.dispose();
      pipeline?.dispose(); // also stops the camera
    } catch {
      /* already broken */
    }
  };
  // three only logs shader compile/link errors; surface them to the user as well.
  renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
    fail(
      new Error(
        `shader error: program: ${gl.getProgramInfoLog(program) ?? ''} vertex: ${gl.getShaderInfoLog(vertexShader) ?? ''} fragment: ${gl.getShaderInfoLog(fragmentShader) ?? ''}`,
      ),
    );
  };

  try {
    pipeline = new Ps1Pipeline(renderer, source, config.parts);
    pipeline.render(performance.now()); // compiles the shaders now so failures show up before we claim to be ready
  } catch (e) {
    fail(e);
    return;
  }
  if (failed) return;

  const controls = createControls({
    parts: config.parts,
    preset: config.preset,
    onChange: (parts) => pipeline.setParts(parts),
    onPreset: (name) => faceRig?.set(PRESETS[name].face), // the face folder follows: its controls listen to the rig's options
  });

  // Face tracking + the PS1 face mesh. The `?test=ps1mesh` page has no face; the pattern source is never tracked.
  const rig = config.test === null ? new FaceRig(pipeline, source, { forceCpu: config.forceCpu, options: config.face }) : null;
  faceRig = rig;
  if (rig) addFaceControls(controls.gui, rig.options, (o) => rig.set(o));

  const loop = (t: number) => {
    if (failed) return;
    try {
      rig?.frame(t);
      pipeline.render(t);
    } catch (e) {
      fail(e);
      return;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  const debug: Ps1Debug & { readonly videoFit: VideoFit } = {
    ready: true,
    webgl2,
    source: config.source,
    get lowRes(): [number, number] {
      return [pipeline.lowResSize.x, pipeline.lowResSize.y];
    },
    get factor() {
      return pipeline.factor;
    },
    get gpu() {
      const { geometries, textures } = renderer.info.memory;
      return { geometries, textures };
    },
    get parts() {
      return { ...pipeline.parts };
    },
    /** Current cover-fit / mirror of the background pass (see videoToNdc). */
    get videoFit() {
      return { scale: { ...pipeline.videoFit.scale }, mirror: pipeline.videoFit.mirror };
    },
    get preset() {
      return controls.preset;
    },
    setPreset(name: PresetName) {
      controls.setPreset(name);
    },
    setParts(p: Partial<PsxParts>) {
      controls.set({ ...pipeline.parts, ...p });
    },
    ...(rig ? { face: rig.debug } : {}),
    readPixels() {
      pipeline.render(performance.now());
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return { width: w, height: h, base64: bytesToBase64(buf) };
    },
  };
  if (config.test === 'ps1mesh') {
    // Shader pixel tests: the mesh hook must exist before the page reports ready.
    void import('./debug/meshTest').then((m) => {
      m.installMeshTest(pipeline);
      window.__ps1 = debug;
    });
  } else {
    window.__ps1 = debug;
  }
}

void start();
