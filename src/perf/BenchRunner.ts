import { DEFAULT_BENCH_SECONDS } from './params';
import type { FrameRecord } from './FrameProbe';

/** What a variant changes while it runs. `run` (a plain run) changes nothing. */
export interface BenchVariant {
  label: string;
  /** Low-res rows (with pixelate forced on). */
  rows?: number;
  /** Face tracking on or off (off = the tracker skips detection). */
  tracking?: boolean;
}

export const BENCH_VARIANTS: readonly BenchVariant[] = [
  { label: 'rows240-track', rows: 240, tracking: true },
  { label: 'rows480-track', rows: 480, tracking: true },
  { label: 'rows240-notrack', rows: 240, tracking: false },
  { label: 'rows480-notrack', rows: 480, tracking: false },
];

export const RUN_VARIANT: BenchVariant = { label: 'run' };

/** Warm-up before recording: 2 s, but at most a fifth of a short run (benchSeconds=1 warms up for 0.2 s). */
export function warmupFor(durationS: number): number {
  return Math.min(2, durationS / 5);
}

export interface BenchRun {
  variant: BenchVariant;
  warmupS: number;
  durationS: number;
  /** Frames recorded after the warm-up; their gpuMs fill in as the GPU timer results arrive. */
  records: FrameRecord[];
}

export interface BenchResult {
  cancelled: boolean;
  /** Completed runs (a cancelled run's partial variant is dropped). */
  runs: BenchRun[];
}

export interface BenchProgress {
  variant: string;
  /** 0-based position of the variant. */
  index: number;
  count: number;
  phase: 'warmup' | 'record';
  phaseElapsedS: number;
  phaseS: number;
  /** Over the whole plan (every warm-up and recording). */
  elapsedS: number;
  totalS: number;
}

export interface BenchDeps {
  /** Millisecond clock. */
  now(): number;
  /** Put a variant's settings in place. May return a promise (a replay restart): the warm-up starts once it resolves. */
  apply(variant: BenchVariant): void | Promise<void>;
  /** Put the original settings back. Called once when the plan ends, however it ends (done, cancelled, error). */
  restore(): void;
}

type Phase = 'starting' | 'warmup' | 'record';

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';
}

/**
 * Timed benchmark runs. Pure: time comes from the injected clock and frames from {@link feed} (the render loop calls it
 * with every recorded frame record), settings go through `apply` / `restore`. A plan is a list of variants; each is applied,
 * warmed up for {@link warmupFor} seconds (frames not recorded), then recorded for the duration.
 */
export class BenchRunner {
  private plan: BenchVariant[] = [];
  private durationS = 0;
  private warmupS = 0;
  private index = 0;
  private phase: Phase = 'starting';
  private phaseStart = 0;
  private current: FrameRecord[] = [];
  private runs: BenchRun[] = [];
  private active = false;
  private token = 0;
  private settle: { resolve(r: BenchResult): void; reject(e: unknown): void } | null = null;

  constructor(private readonly deps: BenchDeps) {}

  get running(): boolean {
    return this.active;
  }

  /** One run of `seconds` (default 15) with the current settings. */
  runOnce(seconds: number = DEFAULT_BENCH_SECONDS): Promise<BenchResult> {
    return this.start([RUN_VARIANT], seconds);
  }

  /** The four variants of {@link BENCH_VARIANTS}, each recorded for `seconds` (default 15). */
  runVariants(seconds: number = DEFAULT_BENCH_SECONDS): Promise<BenchResult> {
    return this.start(BENCH_VARIANTS, seconds);
  }

  /** Stop now: the original settings come back, and the promise resolves with `cancelled: true`. No-op when idle. */
  cancel(): void {
    if (this.active) this.finish(true);
  }

  /** Hand over every rendered frame while a run is going (ignored otherwise). */
  feed(record: FrameRecord): void {
    if (!this.active) return;
    const now = this.deps.now();
    if (this.phase === 'warmup') {
      if (now - this.phaseStart < this.warmupS * 1000) return;
      this.phase = 'record';
      this.phaseStart = now;
    }
    if (this.phase !== 'record') return;
    if (now - this.phaseStart >= this.durationS * 1000) {
      this.runs.push({ variant: this.plan[this.index]!, warmupS: this.warmupS, durationS: this.durationS, records: this.current });
      this.begin(this.index + 1);
      return;
    }
    this.current.push(record);
  }

  get progress(): BenchProgress | null {
    if (!this.active) return null;
    const perVariant = this.warmupS + this.durationS;
    const phaseS = this.phase === 'record' ? this.durationS : this.warmupS;
    const phaseElapsedS = Math.min(phaseS, Math.max(0, (this.deps.now() - this.phaseStart) / 1000));
    const before = this.index * perVariant + (this.phase === 'record' ? this.warmupS : 0);
    return {
      variant: this.plan[this.index]!.label,
      index: this.index,
      count: this.plan.length,
      phase: this.phase === 'record' ? 'record' : 'warmup',
      phaseElapsedS,
      phaseS,
      elapsedS: before + phaseElapsedS,
      totalS: this.plan.length * perVariant,
    };
  }

  private start(plan: readonly BenchVariant[], seconds: number): Promise<BenchResult> {
    if (this.active) throw new Error('a benchmark is already running');
    if (!(seconds > 0) || !Number.isFinite(seconds)) throw new RangeError(`seconds must be > 0, got ${seconds}`);
    this.plan = [...plan];
    this.durationS = seconds;
    this.warmupS = warmupFor(seconds);
    this.runs = [];
    this.active = true;
    this.token++;
    return new Promise<BenchResult>((resolve, reject) => {
      this.settle = { resolve, reject };
      this.begin(0);
    });
  }

  /** Apply variant `i` (or finish when there is none), then warm up. */
  private begin(i: number): void {
    if (i >= this.plan.length) {
      this.finish(false);
      return;
    }
    this.index = i;
    this.current = [];
    this.phase = 'starting';
    this.phaseStart = this.deps.now();
    const token = this.token;
    let pending: void | Promise<void>;
    try {
      pending = this.deps.apply(this.plan[i]!);
    } catch (e) {
      this.finish(false, e);
      return;
    }
    const ready = (): void => {
      if (token !== this.token || !this.active) return; // cancelled or failed meanwhile
      this.phase = 'warmup';
      this.phaseStart = this.deps.now();
    };
    if (isThenable(pending)) {
      pending.then(ready, (e: unknown) => {
        if (token === this.token && this.active) this.finish(false, e);
      });
    } else {
      ready();
    }
  }

  private finish(cancelled: boolean, error?: unknown): void {
    const settle = this.settle;
    this.settle = null;
    this.active = false;
    this.token++;
    try {
      this.deps.restore();
    } catch (e) {
      error ??= e;
    }
    if (error !== undefined) settle?.reject(error);
    else settle?.resolve({ cancelled, runs: this.runs });
  }
}
