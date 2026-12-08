import type { BenchProgress } from './BenchRunner';
import type { Percentiles, PerfSnapshot } from './FrameProbe';
import type { TimerMode } from './GpuTimer';

const ms = (v: number): string => v.toFixed(2);
const one = (v: number): string => (Number.isFinite(v) ? v.toFixed(1) : '--');

function pair(label: string, p: Percentiles): string {
  return p.count === 0 ? `${label} n/a` : `${label.padEnd(10)} ${ms(p.p50)} / ${ms(p.p95)} ms`;
}

/** One line of benchmark progress, shared by the overlay and the panel. */
export function progressText(p: BenchProgress): string {
  const phase = p.phase === 'record' ? 'recording' : 'warm-up';
  return `${p.variant} ${p.index + 1}/${p.count} ${phase} ${p.phaseElapsedS.toFixed(1)}/${p.phaseS.toFixed(1)} s | total ${p.elapsedS.toFixed(1)}/${p.totalS.toFixed(1)} s`;
}

/** The overlay's text lines for a snapshot, the timer mode and (during a run) the benchmark progress. Pure. */
export function formatOverlay(s: PerfSnapshot, mode: TimerMode, progress: BenchProgress | null): string[] {
  const lines = [
    '           p50 / p95',
    pair('track', s.track),
    pair('render cpu', s.renderCpu),
    pair('gpu', s.gpu),
    pair('frame', s.frame),
    `fps ${one(s.fps)}  track fps ${one(s.trackingFps)}  drops ${s.drops}`,
    `timer ${mode}${mode === 'cpu' ? ' (no gpu timer)' : ''}`,
  ];
  if (progress) lines.push(`bench ${progressText(progress)}`);
  return lines;
}
