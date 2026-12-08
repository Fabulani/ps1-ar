import './debug';
import type { Ps1Debug } from './debug';
import * as THREE from 'three';
import { parseConfig } from './config';
import { CameraSource } from './input/CameraSource';
import { CameraError, describeCameraError } from './input/cameraError';
import type { FrameSource } from './input/FrameSource';
import { PatternSource } from './input/PatternSource';
import { ReplaySource } from './input/ReplaySource';
import { createRenderer, WebGl2UnavailableError, type AppRenderer } from './render/createRenderer';
import type { VideoFit } from './render/coverFit';
import { ModelView } from './render/ModelView';
import { Ps1Pipeline } from './render/Ps1Pipeline';
import { computeInset, swapView, type InsetLayout, type ViewName } from './render/ViewLayout';
import { FaceRig } from './face/FaceRig';
import { HeadRig } from './face/HeadRig';
import type { PsxParts } from './psx/parts';
import { PRESETS, type PresetName } from './psx/presets';
import { PerfSession } from './perf/PerfSession';
import { parsePerfParams } from './perf/params';
import { createControls } from './ui/Controls';
import { addFaceControls } from './ui/faceControls';
import { addPerfControls } from './ui/perfControls';
import { hideStatus, showStatus } from './ui/status';

const canvas = document.getElementById('app');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#app canvas not found');

const config = parseConfig(window.location.search);
/** ?perf=1 (overlay on at start) and ?benchSeconds=N, parsed apart from the app config. */
const perfParams = parsePerfParams(window.location.search);
/** ?mirror=1 mirrors the pattern source like the selfie camera (test hook for the mirror path). */
const patternMirror = new URLSearchParams(window.location.search).get('mirror') === '1';

/** The light frame around the inset (display colour, written as is). */
const INSET_FRAME = new THREE.Color().setRGB(224 / 255, 224 / 255, 236 / 255, THREE.LinearSRGBColorSpace);
/** A pointer that moves more than this many css pixels between down and up is a drag, not a tap. */
const TAP_SLOP_PX = 10;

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
  if (config.source === 'pattern') return new PatternSource(config.pattern, config.grey, 640, 480, patternMirror);
  if (config.source === 'replay') return ReplaySource.create(config.replay);
  return CameraSource.create();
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
  let headRig: HeadRig | null = null;
  let modelView: ModelView | null = null;
  let failed = false;
  const fail = (e: unknown): void => {
    if (failed) return;
    failed = true;
    console.error(e);
    showStatus(RENDER_ERROR_MESSAGE, reload);
    try {
      headRig?.dispose();
      faceRig?.dispose();
      modelView?.dispose();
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

  // Model view: a PS1 icosahedron stands in until the live head replaces it (camera sources, see the face rig below). Its
  // Ps1Materials get snap / snap grid / affine from the look parts automatically (ModelView.sync).
  const model = new ModelView();
  modelView = model;
  const viewState: { view: ViewName; inset: boolean } = { view: config.view, inset: config.inset };
  const lowSize = new THREE.Vector2();
  const surface = renderer.domElement; // the #app canvas

  /** The inset's layout right now, or null while it is off. */
  const currentInset = (): InsetLayout | null => {
    const cssW = surface.clientWidth;
    const cssH = surface.clientHeight;
    if (!viewState.inset || !(cssW > 0) || !(cssH > 0)) return null;
    renderer.getDrawingBufferSize(lowSize);
    // css pixels per low-res cell: the screen pass maps gl_FragCoord / factor to a cell
    const cell = { w: (cssW * pipeline.factor) / lowSize.x, h: (cssH * pipeline.factor) / lowSize.y };
    return computeInset({ w: pipeline.lowResSize.x, h: pipeline.lowResSize.y }, { w: cssW, h: cssH }, cell);
  };

  let perf: PerfSession | null = null; // created below, once the face rig exists; key T reaches it through this
  const controls = createControls({
    parts: config.parts,
    preset: config.preset,
    inset: viewState.inset,
    onChange: (parts) => pipeline.setParts(parts),
    onPreset: (name) => faceRig?.set(PRESETS[name].face), // the face folder follows: its controls listen to the rig's options
    onInset: (on) => {
      viewState.inset = on;
      if (!on) viewState.view = 'camera'; // nothing to swap to
    },
    onTogglePerf: () => perf?.toggleOverlay(),
    onSwapView: () => {
      if (viewState.inset) viewState.view = swapView(viewState.view);
    },
  });

  // Once per frame, after the layout is current and before the target is drawn (so once, however many views there are):
  // pick the views from the state and give the model its look.
  pipeline.beforeScene.push(() => {
    const inset = currentInset();
    if (!inset) {
      pipeline.setViews(null);
      return;
    }
    const full = { w: pipeline.lowResSize.x, h: pipeline.lowResSize.y };
    const frame = pipeline.borderView(inset.low, INSET_FRAME);
    if (viewState.view === 'camera') {
      model.sync(pipeline.parts, pipeline.lowResSize, inset.content);
      pipeline.setViews([...pipeline.cameraViews('full'), frame, model.view(inset.content)]);
    } else {
      model.sync(pipeline.parts, pipeline.lowResSize, full);
      pipeline.setViews([model.view('full'), frame, ...pipeline.cameraViews(inset.content)]);
    }
  });

  // Tap (a pointer that goes down and up in the inset without moving much) swaps the views.
  let down: { id: number; x: number; y: number } | null = null;
  surface.addEventListener('pointerdown', (e) => {
    down = e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  });
  surface.addEventListener('pointercancel', () => {
    down = null;
  });
  surface.addEventListener('pointerup', (e) => {
    const start = down;
    down = null;
    if (!start || start.id !== e.pointerId || Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_SLOP_PX) return;
    const box = surface.getBoundingClientRect();
    if (currentInset()?.hitTest(e.clientX - box.left, e.clientY - box.top)) viewState.view = swapView(viewState.view);
  });

  // Face tracking + the PS1 face mesh. The `?test=ps1mesh` page has no face; the pattern source is never tracked.
  const rig = config.test === null ? new FaceRig(pipeline, source, { forceCpu: config.forceCpu, options: config.face }) : null;
  faceRig = rig;
  if (rig) addFaceControls(controls.gui, rig.options, (o) => rig.set(o));
  // The live head replaces the placeholder in the model view (camera sources only: the pattern source has no face, so it keeps
  // the placeholder); it is only fed while that view is drawn. There is no `config.mirror`, so the head is always mirrored.
  if (rig && source.tracked) headRig = new HeadRig(rig, renderer, model, true);

  // Frame-time overlay, CSV export and benchmark runs (src/perf). Tracking can be switched off for the "notrack" variants.
  const session = new PerfSession({
    gl: renderer.getContext() as WebGL2RenderingContext, // createRenderer only returns WebGL2 contexts
    surface,
    source,
    getParts: () => ({ ...pipeline.parts }),
    setParts: (p) => controls.set(p),
    getPreset: () => controls.preset,
    lowRes: () => ({ w: pipeline.lowResSize.x, h: pipeline.lowResSize.y }),
    tracking: rig
      ? {
          getEnabled: () => rig.trackingEnabled,
          setEnabled: (on) => {
            rig.trackingEnabled = on;
          },
          detectionCount: () => rig.detectionCount,
          options: () => ({ ...rig.options }),
          delegate: () => rig.debug.delegate,
        }
      : undefined,
    benchSeconds: perfParams.benchSeconds,
  });
  perf = session;
  const perfPanel = addPerfControls(
    controls.gui,
    { overlay: false, benchSeconds: perfParams.benchSeconds },
    {
      onOverlay: (on) => session.setOverlay(on),
      run: () => void session.run().catch((e: unknown) => console.error(e)),
      runVariants: () => void session.runVariants().catch((e: unknown) => console.error(e)),
      cancel: () => session.cancel(),
    },
  );
  session.onStatus = perfPanel.setProgress;
  session.onOverlayChange = perfPanel.setOverlay;
  if (perfParams.overlay) session.setOverlay(true);

  const loop = (t: number) => {
    if (failed) return;
    try {
      session.trackStart();
      rig?.frame(t);
      session.trackEnd();
      if (viewState.inset) model.update(t, viewState.view === 'model' ? pipeline.lowResSize.x / pipeline.lowResSize.y : 1);
      session.renderStart();
      pipeline.render(t);
      session.renderEnd(t);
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
    ...(headRig ? { head: headRig.debug } : {}),
    get view() {
      return viewState.view;
    },
    setView(v: ViewName) {
      if (v === 'model') controls.setInset(true);
      viewState.view = v;
    },
    get inset() {
      const l = currentInset();
      return l ? { low: { ...l.low }, css: { ...l.css } } : null;
    },
    setInset(on: boolean) {
      controls.setInset(on);
    },
    perf: {
      get stats() {
        return session.stats;
      },
      get mode() {
        return session.mode;
      },
      get running() {
        return session.running;
      },
      get progress() {
        return session.progress;
      },
      get lastCsv() {
        return session.lastCsv;
      },
      get replay() {
        return window.__replay ?? null;
      },
      run: (seconds) => session.run(seconds),
      runVariants: (seconds) => session.runVariants(seconds),
      cancel: () => session.cancel(),
    },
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
