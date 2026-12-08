/**
 * One Euro filter (Casiez, Roussel, Vogel; CHI 2012): a first-order low-pass whose cutoff rises with the
 * signal's speed, so it removes jitter when still and adds little lag when moving.
 *
 *   cutoff = minCutoff + beta * |filtered derivative|
 *   alpha  = 1 / (1 + tau / dt),  tau = 1 / (2 pi cutoff)
 *
 * Time is in seconds. Units of `beta` are 1 / (signal units per second), so for landmarks in normalised
 * image coordinates it is much larger than the usual pixel-space values.
 */
export interface OneEuroParams {
  /** Cutoff in Hz at zero speed. Lower = smoother and laggier when still. */
  minCutoff: number;
  /** Speed coefficient. Higher = less lag during fast motion (and more jitter passes through). */
  beta: number;
  /** Cutoff in Hz for the derivative estimate. */
  dCutoff: number;
}

/** Conservative defaults for normalised landmark coordinates sampled at ~30 Hz. */
export const DEFAULT_LANDMARK_SMOOTHING: OneEuroParams = { minCutoff: 2, beta: 20, dCutoff: 1 };

/** Parameters under which the filter is (practically) a pass-through: a 10 kHz cutoff at 30 Hz sampling gives alpha ~ 0.9995. */
export const SMOOTHING_OFF: OneEuroParams = { minCutoff: 10_000, beta: 0, dCutoff: 1 };

function smoothingFactor(cutoffHz: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  private y = 0;
  private dy = 0;
  private t = 0;
  private primed = false;

  constructor(public params: OneEuroParams) {}

  /** Filter one sample taken at time `tSeconds`. Samples that do not advance time return the last output. */
  filter(x: number, tSeconds: number): number {
    if (!this.primed) {
      this.primed = true;
      this.y = x;
      this.dy = 0;
      this.t = tSeconds;
      return x;
    }
    const dt = tSeconds - this.t;
    if (!(dt > 0)) return this.y;
    const { minCutoff, beta, dCutoff } = this.params;
    const dx = (x - this.y) / dt;
    this.dy += smoothingFactor(dCutoff, dt) * (dx - this.dy);
    const a = smoothingFactor(minCutoff + beta * Math.abs(this.dy), dt);
    this.y += a * (x - this.y);
    this.t = tSeconds;
    return this.y;
  }

  reset(): void {
    this.primed = false;
  }
}

/** A bank of independent One Euro filters over a flat array (e.g. 478 landmarks x 3), filtered in place. */
export class OneEuroFilterArray {
  private readonly y: Float64Array;
  private readonly dy: Float64Array;
  private t = 0;
  private primed = false;

  constructor(
    readonly length: number,
    private params: OneEuroParams,
  ) {
    this.y = new Float64Array(length);
    this.dy = new Float64Array(length);
  }

  setParams(p: OneEuroParams): void {
    this.params = p;
  }

  /** Overwrites `values` with the filtered values. */
  filter(values: Float32Array, tSeconds: number): void {
    const n = this.length;
    if (values.length < n) throw new RangeError(`expected at least ${n} values, got ${values.length}`);
    const { y, dy } = this;
    if (!this.primed) {
      this.primed = true;
      this.t = tSeconds;
      for (let i = 0; i < n; i++) {
        y[i] = values[i]!;
        dy[i] = 0;
      }
      return;
    }
    const dt = tSeconds - this.t;
    if (!(dt > 0)) {
      for (let i = 0; i < n; i++) values[i] = y[i]!;
      return;
    }
    const { minCutoff, beta, dCutoff } = this.params;
    const aD = smoothingFactor(dCutoff, dt);
    const invDt = 1 / dt;
    const tauScale = 1 / (2 * Math.PI);
    for (let i = 0; i < n; i++) {
      const prev = y[i]!;
      const x = values[i]!;
      const d = dy[i]! + aD * ((x - prev) * invDt - dy[i]!);
      dy[i] = d;
      const cutoff = minCutoff + beta * Math.abs(d);
      const a = 1 / (1 + (tauScale / cutoff) / dt);
      const out = prev + a * (x - prev);
      y[i] = out;
      values[i] = out;
    }
    this.t = tSeconds;
  }

  reset(): void {
    this.primed = false;
  }
}
