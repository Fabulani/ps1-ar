import { percentileNearestRank } from './RollingStats';
import type { FrameRecord } from './FrameProbe';

/** Run metadata for the #-comment header. */
export interface CsvMeta {
  /** ISO date-time of the export. */
  date: string;
  userAgent: string;
  /** Screen size in css pixels, "WxH". */
  screen: string;
  dpr: number;
  /** Canvas css size, "WxH". */
  canvasCss: string;
  /** Source video resolution "WxH" (null when the source has none). */
  video: string | null;
  /** Low-res target "WxH" when the run started. */
  lowRes: string;
  preset: string;
  /** The look parts (JSON). */
  parts: unknown;
  /** The face options (JSON), null without a face rig. */
  face: unknown;
  /** Tracking delegate: 'GPU' | 'CPU' | 'none'. */
  delegate: string;
  /** 'gpu-timer' or 'cpu' (see GpuTimer). */
  timerMode: string;
  /** 'camera' | 'pattern' | 'replay'. */
  source: string;
  /** 'run' or 'variants'. */
  variant: string;
  warmupS: number;
  durationS: number;
}

export interface CsvRun {
  /** The variant label ('run' for a plain run); the `variant` column. */
  variant: string;
  records: readonly FrameRecord[];
  /** What this run used, when it differs between variants. */
  lowRes: string;
  tracking: boolean;
  parts: unknown;
}

export interface MetricSummary {
  p50: number;
  p95: number;
  mean: number;
  count: number;
}

export interface RunSummary {
  frames: number;
  frame: MetricSummary;
  track: MetricSummary;
  renderCpu: MetricSummary;
  gpu: MetricSummary;
  /** 1000 / mean frame time. */
  fps: number;
  /** Detections per second of recorded time. */
  trackingFps: number;
  drops: number;
  dropPct: number;
}

export const CSV_COLUMNS = ['variant', 'frame', 't_ms', 'frame_ms', 'track_ms', 'render_cpu_ms', 'gpu_ms', 'detected', 'dropped'] as const;

function metric(values: number[]): MetricSummary {
  const n = values.length;
  if (n === 0) return { p50: NaN, p95: NaN, mean: NaN, count: 0 };
  const sorted = Float64Array.from(values).sort();
  let sum = 0;
  for (const v of values) sum += v;
  return { p50: percentileNearestRank(sorted, 50), p95: percentileNearestRank(sorted, 95), mean: sum / n, count: n };
}

/** p50 / p95 / mean (nearest rank) of every metric over the records, plus fps, tracking fps and drops. */
export function summarize(records: readonly FrameRecord[]): RunSummary {
  const frame: number[] = [];
  const track: number[] = [];
  const render: number[] = [];
  const gpu: number[] = [];
  let detections = 0;
  let drops = 0;
  let frameSum = 0;
  for (const r of records) {
    frame.push(r.frameMs);
    frameSum += r.frameMs;
    render.push(r.renderCpuMs);
    if (r.trackMs !== null) track.push(r.trackMs);
    if (r.gpuMs !== null) gpu.push(r.gpuMs);
    if (r.detected) detections++;
    if (r.dropped) drops++;
  }
  const n = records.length;
  return {
    frames: n,
    frame: metric(frame),
    track: metric(track),
    renderCpu: metric(render),
    gpu: metric(gpu),
    fps: n === 0 ? NaN : (1000 * n) / frameSum,
    trackingFps: n === 0 ? NaN : (1000 * detections) / frameSum,
    drops,
    dropPct: n === 0 ? NaN : (100 * drops) / n,
  };
}

const num = (v: number, digits = 3): string => (Number.isFinite(v) ? v.toFixed(digits) : 'n/a');
const cell = (v: number | null): string => (v === null ? '' : v.toFixed(3));
/** One line: newlines and control characters become spaces. */
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

function summaryLines(label: string, s: RunSummary): string[] {
  const m = (name: string, v: MetricSummary): string =>
    `# summary ${label} ${name} p50=${num(v.p50)} p95=${num(v.p95)} mean=${num(v.mean)} n=${v.count}`;
  return [
    m('frame_ms', s.frame),
    m('track_ms', s.track),
    m('render_cpu_ms', s.renderCpu),
    m('gpu_ms', s.gpu),
    `# summary ${label} fps=${num(s.fps, 2)} tracking_fps=${num(s.trackingFps, 2)} frames=${s.frames} drops=${s.drops} drop_pct=${num(s.dropPct, 2)}`,
  ];
}

/**
 * The CSV text: `#`-comment metadata (one `# key: value` per line), the header row, one row per recorded frame of every
 * run (`variant` column first; `t_ms` is relative to the run's first recorded frame; empty cell = no value), and a final
 * block of `# summary` lines per run with p50 / p95 / mean of each metric, fps, tracking fps and drops. Pure.
 */
export function buildCsv(meta: CsvMeta, runs: readonly CsvRun[]): string {
  const out: string[] = [
    '# ps1-ar performance run',
    `# date: ${oneLine(meta.date)}`,
    `# user_agent: ${oneLine(meta.userAgent)}`,
    `# screen: ${oneLine(meta.screen)}`,
    `# dpr: ${meta.dpr}`,
    `# canvas_css: ${oneLine(meta.canvasCss)}`,
    `# video: ${meta.video === null ? 'none' : oneLine(meta.video)}`,
    `# low_res: ${oneLine(meta.lowRes)}`,
    `# preset: ${oneLine(meta.preset)}`,
    `# parts: ${JSON.stringify(meta.parts)}`,
    `# face_options: ${JSON.stringify(meta.face)}`,
    `# delegate: ${oneLine(meta.delegate)}`,
    `# timer_mode: ${oneLine(meta.timerMode)}`,
    `# source: ${oneLine(meta.source)}`,
    `# variant: ${oneLine(meta.variant)}`,
    `# warmup_s: ${meta.warmupS}`,
    `# duration_s: ${meta.durationS}`,
  ];
  for (const run of runs) {
    out.push(`# run ${run.variant} low_res: ${oneLine(run.lowRes)}`);
    out.push(`# run ${run.variant} tracking: ${run.tracking ? 'on' : 'off'}`);
    out.push(`# run ${run.variant} parts: ${JSON.stringify(run.parts)}`);
  }
  out.push(CSV_COLUMNS.join(','));
  for (const run of runs) {
    const t0 = run.records[0]?.t ?? 0;
    run.records.forEach((r, i) => {
      out.push([run.variant, i, (r.t - t0).toFixed(3), r.frameMs.toFixed(3), cell(r.trackMs), r.renderCpuMs.toFixed(3), cell(r.gpuMs), r.detected ? 1 : 0, r.dropped ? 1 : 0].join(','));
    });
  }
  for (const run of runs) out.push(...summaryLines(run.variant, summarize(run.records)));
  return `${out.join('\n')}\n`;
}

/** `ps1ar-<label>-<UTC timestamp>.csv`: the label and the date only, nothing about the device. */
export function csvFilename(label: string, date: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}T${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
  const safe = label.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'run';
  return `ps1ar-${safe}-${stamp}.csv`;
}
