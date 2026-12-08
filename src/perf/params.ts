/** Default length of a benchmark run in seconds (`?benchSeconds=` overrides it). */
export const DEFAULT_BENCH_SECONDS = 15;
const MIN_BENCH_SECONDS = 0.1;
const MAX_BENCH_SECONDS = 600;

export interface PerfParams {
  /** Recording length of one run / of each variant. */
  benchSeconds: number;
  /** `?perf=1`: start with the overlay on. */
  overlay: boolean;
}

/**
 * The perf URL parameters, parsed on their own (src/config.ts does not know them): `?perf=1|true|on` and
 * `?benchSeconds=N` (0.1..600; anything else keeps the default of 15). The e2e tests use a short benchSeconds.
 */
export function parsePerfParams(search: string): PerfParams {
  const q = new URLSearchParams(search);
  const raw = q.get('benchSeconds');
  const n = raw === null || raw.trim() === '' ? Number.NaN : Number(raw);
  const benchSeconds = Number.isFinite(n) && n >= MIN_BENCH_SECONDS && n <= MAX_BENCH_SECONDS ? n : DEFAULT_BENCH_SECONDS;
  const overlay = ['1', 'true', 'on'].includes((q.get('perf') ?? '').toLowerCase());
  return { benchSeconds, overlay };
}
