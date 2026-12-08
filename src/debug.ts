import type { SourceKind } from './config';
import type { FaceDetail } from './face/ps1Face';
import type { PsxParts } from './psx/parts';
import type { PresetName } from './psx/presets';
import type { Rect, ViewName } from './render/ViewLayout';
import type { BenchProgress } from './perf/BenchRunner';
import type { PerfSnapshot } from './perf/FrameProbe';
import type { TimerMode } from './perf/GpuTimer';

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
  /** three.js' live GPU resource counts (renderer.info.memory): a topology switch must not grow them. */
  readonly gpu: { geometries: number; textures: number };
  /** The look preset last picked (dropdown, ?preset= or setPreset); changing single controls afterwards does not alter it. */
  readonly preset: PresetName;
  /** Apply a preset: every part and face option it covers (like picking it in the panel). */
  setPreset(name: PresetName): void;
  setParts(p: Partial<PsxParts>): void;
  /** Render a frame and read the canvas back synchronously. RGBA, bottom-left origin, base64. */
  readPixels(): { width: number; height: number; base64: string };
  /** Face mesh state (absent on the `?test=ps1mesh` page). */
  readonly face?: FaceDebug;
  /** The live PS1 head in the model view (camera sources only; absent on the pattern source and the `?test=ps1mesh` page). */
  readonly head?: HeadDebug;
  /** What fills the main view: the camera picture or the 3D model view (the other one is in the inset). */
  readonly view: ViewName;
  /** Choose the main view (like a tap on the inset or key M). 'model' switches the inset on if it was off. */
  setView(view: ViewName): void;
  /** The inset rect, or null while the inset is off. */
  readonly inset: InsetDebug | null;
  /** Switch the model inset on or off (the "model inset" panel checkbox). Off puts the camera back in the main view. */
  setInset(on: boolean): void;
  /** Frame-time statistics and benchmark runs (see src/perf). */
  readonly perf: PerfDebug;
}

/** `window.__ps1.perf`: the perf overlay's numbers and the benchmark runs. */
export interface PerfDebug {
  /** Current p50 / p95 per metric over the rolling window, plus fps, tracking fps and drops. */
  readonly stats: PerfSnapshot;
  /** 'gpu-timer' (EXT_disjoint_timer_query_webgl2) or 'cpu' (no GPU timer: CPU time around the submit only). */
  readonly mode: TimerMode;
  readonly running: boolean;
  /** Variant, phase and elapsed / total seconds while a run is going, else null. */
  readonly progress: BenchProgress | null;
  /** The CSV of the last completed run, or null. */
  readonly lastCsv: string | null;
  /** The replay source (`source=replay`): runs restart it from its first frame; null for other sources. */
  readonly replay: { restart(): Promise<void> } | null;
  /** Run once (default `?benchSeconds=` or 15 s) with the current settings; downloads the CSV and resolves with it (null if cancelled). */
  run(seconds?: number): Promise<string | null>;
  /** Run the four variants (rows 240 / 480 x tracking on / off), each `seconds` (default as above); the settings are restored afterwards. */
  runVariants(seconds?: number): Promise<string | null>;
  cancel(): void;
}

/** `window.__ps1.inset`: where the inset is. */
export interface InsetDebug {
  /** Low-res target pixels, ORIGIN BOTTOM-LEFT (like readPixels and the shader). Includes the 1 px frame. */
  readonly low: Rect;
  /** Canvas css pixels, ORIGIN TOP-LEFT (like pointer events). */
  readonly css: Rect;
}

/** `window.__ps1.head`: state of the live head model (see src/face/HeadRig.ts). */
export interface HeadDebug {
  readonly triangles: number;
  readonly vertices: number;
  /** The head has had a tracking result and is shown (hidden before the first one); it is only drawn while the model view is. */
  readonly visible: boolean;
  /** The skin colour last read from the face atlas (display bytes), or null before the first read. */
  readonly skin: [number, number, number] | null;
}

/** `window.__ps1.face`: live state of the face mesh (see main.ts). */
export interface FaceDebug {
  /** The mesh is drawn this frame (tracking has a face and "show mesh" is on). */
  readonly visible: boolean;
  /** Topology in use ("low" / "mid"). */
  readonly detail: FaceDetail;
  /** Triangles of the decimated face mesh. */
  readonly triangles: number;
  readonly vertices: number;
  /** Tracking delegate in use; null while there is no tracker (pattern source, still loading, or failed). */
  readonly delegate: 'GPU' | 'CPU' | null;
  /** Detections run so far (with or without a face). */
  readonly detections: number;
  /** Detections that found a face. */
  readonly withFace: number;
  /** CPU time of the last detection in ms. */
  readonly lastMs: number;
  /** Face-atlas bakes so far. */
  readonly bakes: number;
  /** Atlas size in texels per side. */
  readonly atlasSize: number;
  /** NDC bounding box [minX, minY, maxX, maxY] of the mesh in the low-res target, or null without a face. */
  readonly bounds: [number, number, number, number] | null;
  /** The baked atlas read back from the GPU: RGBA bytes (row 0 = bottom row), base64; `levels` is the posterise level count (256 = off). */
  readAtlas(): { size: number; levels: number; base64: string };
  /** Failure of the tracker (asset load etc.), if any. */
  readonly error: string | null;
  /** Change the face options (the same ones as the "face" panel folder). */
  set(options: Partial<FaceOptions>): void;
}

export interface FaceOptions {
  showMesh: boolean;
  lighting: boolean;
  /** Topology: "low" (about 100 triangles) or "mid" (280). */
  detail: FaceDetail;
  /** Flat shading (one light term per triangle) instead of Gouraud. */
  flatShading: boolean;
  /** Quantise the baked atlas colours to `posteriseLevels` per channel. */
  posterise: boolean;
  posteriseLevels: number;
  atlasSize: number;
  depthScale: number;
  smoothing: boolean;
  trackingHz: number;
}

/** One vertex of a `?test=ps1mesh` mesh: where it lands (NDC), its clip w, atlas UV and optional normal (view space). */
export interface MeshTestVertex {
  ndc: [number, number];
  w: number;
  uv: [number, number];
  normal?: [number, number, number];
}

/** A mesh for the shader pixel tests, drawn with the PS1 material (see src/debug/meshTest.ts). */
export interface MeshTestSpec {
  vertices: MeshTestVertex[];
  /** Counter-clockwise on screen. */
  triangles: [number, number, number][];
  atlasSize: number;
  /** RGBA bytes, row 0 = bottom row (v = 0). */
  atlasRgba: number[];
  /** Lighting (default off). */
  lighting?: boolean;
  /** Flat shading from the triangles' own normals instead of Gouraud from the vertex normals (default off). */
  flat?: boolean;
}

export interface MeshTestApi {
  show(spec: MeshTestSpec): void;
  hide(): void;
  /** View-space position of every vertex of the mesh shown last (what the vertex NDC and w were turned into). */
  readonly view: [number, number, number][];
}

declare global {
  interface Window {
    __ps1?: Ps1Debug;
    __ps1mesh?: MeshTestApi;
  }
}
