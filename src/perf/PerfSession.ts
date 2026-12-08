import type { FrameSource } from '../input/FrameSource';
import type { PsxParts } from '../psx/parts';
import type { FaceOptions } from '../debug';
import { BenchRunner, type BenchProgress, type BenchResult, type BenchVariant } from './BenchRunner';
import { buildCsv, csvFilename, type CsvMeta, type CsvRun } from './csv';
import { downloadText } from './download';
import { FrameProbe, type FrameRecord, type PerfSnapshot } from './FrameProbe';
import { GpuTimer, type GpuTimerGl, type TimerMode } from './GpuTimer';
import { Overlay } from './Overlay';
import { formatOverlay, progressText } from './overlayFormat';
import { DEFAULT_BENCH_SECONDS } from './params';

/** Where the session reads and changes the app (main.ts provides it). */
export interface PerfSessionDeps {
  gl: GpuTimerGl;
  surface: HTMLElement;
  source: FrameSource;
  /** The look parts in use, and a way to replace them (the panel follows). */
  getParts(): PsxParts;
  setParts(parts: PsxParts): void;
  getPreset(): string;
  /** Low-res target size right now. */
  lowRes(): { w: number; h: number };
  /** Face tracking: absent without a face rig. */
  tracking?: {
    getEnabled(): boolean;
    setEnabled(on: boolean): void;
    detectionCount(): number;
    options(): FaceOptions;
    delegate(): 'GPU' | 'CPU' | null;
  };
  benchSeconds?: number;
}

interface VariantInfo {
  lowRes: string;
  tracking: boolean;
  parts: PsxParts;
}

/**
 * Everything the perf feature needs in the app: the per-frame probe and GPU timer (fed from the render loop through
 * {@link trackStart} / {@link trackEnd} / {@link renderStart} / {@link renderEnd}), the overlay, and the benchmark runs
 * (apply / restore of the settings, CSV and download at the end).
 */
export class PerfSession {
  readonly probe = new FrameProbe();
  readonly timer: GpuTimer;
  readonly overlay: Overlay;
  readonly runner: BenchRunner;
  /** The progress line for the panel; called while a run is going and when it ends. */
  onStatus: ((text: string) => void) | null = null;
  /** The overlay was shown or hidden. */
  onOverlayChange: ((on: boolean) => void) | null = null;
  lastCsv: string | null = null;

  private readonly benchSeconds: number;
  private statusTimer: number | null = null;
  private t0 = 0;
  private t1 = 0;
  private count0 = 0;
  private detected = false;
  private trackMs: number | null = null;
  private tagIndex = 0;
  private original: { parts: PsxParts; tracking: boolean } | null = null;
  private info = new Map<string, VariantInfo>();
  private readonly onGpu = (tag: number, ms: number): void => this.probe.setGpu(tag, ms);

  constructor(private readonly deps: PerfSessionDeps) {
    this.benchSeconds = deps.benchSeconds ?? DEFAULT_BENCH_SECONDS;
    this.timer = new GpuTimer(deps.gl);
    this.overlay = new Overlay(() => formatOverlay(this.probe.snapshot(), this.timer.mode, this.runner.progress));
    this.runner = new BenchRunner({
      now: () => performance.now(),
      apply: (v) => this.apply(v),
      restore: () => this.restore(),
    });
  }

  get mode(): TimerMode {
    return this.timer.mode;
  }

  get stats(): PerfSnapshot {
    return this.probe.snapshot();
  }

  get running(): boolean {
    return this.runner.running;
  }

  get progress(): BenchProgress | null {
    return this.runner.progress;
  }

  // ---- render loop hooks (no allocation beyond the frame record) ----

  /** Just before the tracking step (rig.frame). */
  trackStart(): void {
    this.t0 = performance.now();
    this.count0 = this.deps.tracking?.detectionCount() ?? 0;
  }

  /** Just after it: a detection ran if the tracker's count moved. */
  trackEnd(): void {
    const now = performance.now();
    this.detected = (this.deps.tracking?.detectionCount() ?? 0) !== this.count0;
    this.trackMs = this.detected ? now - this.t0 : null;
  }

  /** Just before pipeline.render. */
  renderStart(): void {
    this.tagIndex = this.probe.nextIndex;
    this.timer.begin(this.tagIndex);
    this.t1 = performance.now();
  }

  /** Just after it; `t` is the rAF timestamp. */
  renderEnd(t: number): void {
    const renderMs = performance.now() - this.t1;
    this.timer.end();
    this.timer.poll(this.onGpu);
    const rec = this.probe.record(t, this.trackMs, renderMs);
    if (rec) this.runner.feed(rec);
  }

  // ---- overlay ----

  setOverlay(on: boolean): void {
    if (on === this.overlay.visible) return;
    this.overlay.setVisible(on);
    this.onOverlayChange?.(on);
  }

  toggleOverlay(): void {
    this.setOverlay(!this.overlay.visible);
  }

  // ---- runs ----

  /** One run (default: ?benchSeconds= or 15 s). Resolves with the CSV, or null if cancelled. Also downloads the file. */
  run(seconds: number = this.benchSeconds): Promise<string | null> {
    return this.execute('run', (s) => this.runner.runOnce(s), seconds);
  }

  /** The four variants, each for `seconds`. */
  runVariants(seconds: number = this.benchSeconds): Promise<string | null> {
    return this.execute('variants', (s) => this.runner.runVariants(s), seconds);
  }

  cancel(): void {
    this.runner.cancel();
  }

  dispose(): void {
    this.runner.cancel();
    this.stopStatus();
    this.timer.dispose();
    this.overlay.dispose();
  }

  private async execute(label: 'run' | 'variants', start: (s: number) => Promise<BenchResult>, seconds: number): Promise<string | null> {
    const { deps } = this;
    if (this.runner.running) throw new Error('a benchmark is already running');
    const startParts = { ...deps.getParts() };
    const startMeta = this.meta(label, seconds);
    this.original = { parts: startParts, tracking: deps.tracking?.getEnabled() ?? true };
    this.info = new Map();
    this.startStatus();
    let result: BenchResult;
    try {
      result = await start(seconds);
    } catch (e) {
      this.stopStatus(`failed: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
    if (result.cancelled) {
      this.stopStatus('cancelled');
      return null;
    }
    const runs: CsvRun[] = result.runs.map((r) => {
      const i = this.info.get(r.variant.label);
      return { variant: r.variant.label, records: r.records as FrameRecord[], lowRes: i?.lowRes ?? startMeta.lowRes, tracking: i?.tracking ?? true, parts: i?.parts ?? startParts };
    });
    const first = result.runs[0];
    const csv = buildCsv({ ...startMeta, warmupS: first?.warmupS ?? startMeta.warmupS, durationS: first?.durationS ?? seconds }, runs);
    this.lastCsv = csv;
    const filename = csvFilename(label, new Date());
    downloadText(filename, csv);
    this.stopStatus(`done: ${filename}`);
    return csv;
  }

  private async apply(variant: BenchVariant): Promise<void> {
    const { deps } = this;
    const original = this.original!;
    this.probe.reset(); // the previous settings' frame times are no baseline for these
    if (variant.rows !== undefined) deps.setParts({ ...original.parts, pixelate: true, rows: variant.rows });
    if (variant.tracking !== undefined) deps.tracking?.setEnabled(variant.tracking);
    const { w, h } = deps.lowRes();
    this.info.set(variant.label, { lowRes: `${w}x${h}`, tracking: deps.tracking?.getEnabled() ?? false, parts: { ...deps.getParts() } });
    // A replay clip restarts from its first frame, so every run and variant sees the same input.
    if (deps.source.kind === 'replay' && window.__replay) await window.__replay.restart();
  }

  private restore(): void {
    const original = this.original;
    if (!original) return;
    this.deps.setParts({ ...original.parts });
    this.deps.tracking?.setEnabled(original.tracking);
    this.original = null;
  }

  private startStatus(): void {
    this.stopStatus();
    const tick = (): void => {
      const p = this.runner.progress;
      if (p) this.onStatus?.(progressText(p));
    };
    tick();
    this.statusTimer = window.setInterval(tick, 250);
  }

  private stopStatus(final?: string): void {
    if (this.statusTimer !== null) {
      window.clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
    if (final !== undefined) this.onStatus?.(final);
  }

  private meta(variant: 'run' | 'variants', durationS: number): CsvMeta {
    const { deps } = this;
    const { w, h } = deps.lowRes();
    const src = deps.source;
    return {
      date: new Date().toISOString(),
      userAgent: navigator.userAgent,
      screen: `${window.screen.width}x${window.screen.height}`,
      dpr: window.devicePixelRatio,
      canvasCss: `${deps.surface.clientWidth}x${deps.surface.clientHeight}`,
      video: src.width > 0 && src.height > 0 ? `${src.width}x${src.height}` : null,
      lowRes: `${w}x${h}`,
      preset: deps.getPreset(),
      parts: deps.getParts(),
      face: deps.tracking?.options() ?? null,
      delegate: deps.tracking?.delegate() ?? 'none',
      timerMode: this.timer.mode,
      source: src.kind,
      variant,
      warmupS: 0,
      durationS,
    };
  }
}
