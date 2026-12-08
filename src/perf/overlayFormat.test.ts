import { describe, expect, it } from 'vitest';
import { formatOverlay } from './overlayFormat';
import type { PerfSnapshot } from './FrameProbe';
import type { BenchProgress } from './BenchRunner';

const pct = (p50: number, p95: number, count = 100) => ({ p50, p95, count });

const SNAP: PerfSnapshot = {
  frame: pct(16.7, 17.9),
  track: pct(3.2, 5.1, 30),
  renderCpu: pct(1.234, 2),
  gpu: pct(0.8, 1.1, 90),
  fps: 59.94,
  trackingFps: 29.7,
  drops: 2,
  dropsTotal: 5,
  frames: 300,
};

describe('formatOverlay', () => {
  it('shows p50 / p95 for track, render cpu, gpu and frame, then fps, tracking fps, drops and the timer mode', () => {
    const text = formatOverlay(SNAP, 'gpu-timer', null).join('\n');
    expect(text).toMatch(/track\s+3\.20 \/ 5\.10 ms/);
    expect(text).toMatch(/render cpu\s+1\.23 \/ 2\.00 ms/);
    expect(text).toMatch(/gpu\s+0\.80 \/ 1\.10 ms/);
    expect(text).toMatch(/frame\s+16\.70 \/ 17\.90 ms/);
    expect(text).toMatch(/fps 59\.9/);
    expect(text).toMatch(/track fps 29\.7/);
    expect(text).toMatch(/drops 2/);
    expect(text).toMatch(/timer gpu-timer/);
  });

  it('says gpu n/a when there are no GPU times, and names the cpu mode', () => {
    const text = formatOverlay({ ...SNAP, gpu: pct(NaN, NaN, 0) }, 'cpu', null).join('\n');
    expect(text).toContain('gpu n/a');
    expect(text).toMatch(/timer cpu/);
  });

  it('says track n/a when no detection has run (pattern source, tracker loading)', () => {
    const text = formatOverlay({ ...SNAP, track: pct(NaN, NaN, 0), trackingFps: 0 }, 'cpu', null).join('\n');
    expect(text).toContain('track n/a');
  });

  it('shows dashes for fps before the first frame', () => {
    const empty: PerfSnapshot = { ...SNAP, frame: pct(NaN, NaN, 0), renderCpu: pct(NaN, NaN, 0), fps: NaN, trackingFps: NaN, drops: 0, dropsTotal: 0, frames: 0 };
    const text = formatOverlay(empty, 'cpu', null).join('\n');
    expect(text).toContain('fps --');
    expect(text).not.toContain('NaN');
  });

  it('adds a progress line during a run', () => {
    const progress: BenchProgress = { variant: 'rows480-track', index: 1, count: 4, phase: 'record', phaseElapsedS: 3, phaseS: 15, elapsedS: 20, totalS: 68 };
    const lines = formatOverlay(SNAP, 'cpu', progress);
    expect(lines.some((l) => l === 'bench rows480-track 2/4 recording 3.0/15.0 s | total 20.0/68.0 s')).toBe(true);
    const warm = formatOverlay(SNAP, 'cpu', { ...progress, phase: 'warmup', phaseElapsedS: 1, phaseS: 2 });
    expect(warm.some((l) => l.includes('warm-up 1.0/2.0 s'))).toBe(true);
  });
});
