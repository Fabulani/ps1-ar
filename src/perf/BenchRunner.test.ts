import { describe, expect, it } from 'vitest';
import { BENCH_VARIANTS, BenchRunner, warmupFor, type BenchVariant } from './BenchRunner';
import type { FrameRecord } from './FrameProbe';

function rec(i: number): FrameRecord {
  return { index: i, t: i * 100, frameMs: 100, trackMs: null, renderCpuMs: 1, gpuMs: null, detected: false, dropped: false };
}

function setup(opts: { applyThrowsAt?: number } = {}) {
  const clock = { t: 5000 };
  const log: string[] = [];
  let applied = 0;
  const runner = new BenchRunner({
    now: () => clock.t,
    apply: (v: BenchVariant) => {
      if (opts.applyThrowsAt === applied) throw new Error('apply failed');
      applied++;
      log.push(`apply:${v.label}`);
    },
    restore: () => log.push('restore'),
  });
  let n = 0;
  /** Advance the fake clock in 100 ms frames, handing each frame to the runner. */
  const pump = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      clock.t += 100;
      runner.feed(rec(n++));
    }
  };
  return { runner, clock, log, pump };
}

describe('warmupFor', () => {
  it('is 2 s, scaled down to a fifth of short runs', () => {
    expect(warmupFor(15)).toBe(2);
    expect(warmupFor(10)).toBe(2);
    expect(warmupFor(5)).toBe(1);
    expect(warmupFor(1)).toBeCloseTo(0.2);
  });
});

describe('BENCH_VARIANTS', () => {
  it('are the four rows x tracking combinations, in this order', () => {
    expect(BENCH_VARIANTS.map((v) => v.label)).toEqual(['rows240-track', 'rows480-track', 'rows240-notrack', 'rows480-notrack']);
    expect(BENCH_VARIANTS.map((v) => [v.rows, v.tracking])).toEqual([[240, true], [480, true], [240, false], [480, false]]);
  });
});

describe('BenchRunner.runOnce', () => {
  it('warms up, then records for the duration, applying once and restoring afterwards', async () => {
    const { runner, log, pump } = setup();
    const p = runner.runOnce(5); // warm-up min(2, 5/5) = 1 s
    expect(runner.running).toBe(true);
    pump(1); // warm-up: nothing recorded
    expect(runner.progress?.phase).not.toBe('idle');
    pump(5);
    pump(1); // frames after the end are not recorded and not harmful
    const result = await p;
    expect(result.cancelled).toBe(false);
    expect(result.runs.map((r) => r.variant.label)).toEqual(['run']);
    const run = result.runs[0]!;
    expect(run.records.length).toBeGreaterThanOrEqual(49);
    expect(run.records.length).toBeLessThanOrEqual(51);
    expect(run.warmupS).toBe(1);
    expect(run.durationS).toBe(5);
    // the warm-up frames (the first second: indices 0..8) are not in the records
    expect(run.records[0]!.index).toBeGreaterThanOrEqual(9);
    expect(log).toEqual(['apply:run', 'restore']);
    expect(runner.running).toBe(false);
    expect(runner.progress).toBeNull();
  });

  it('defaults to 15 s with a 2 s warm-up', async () => {
    const { runner, pump } = setup();
    const p = runner.runOnce();
    expect(runner.progress).toMatchObject({ totalS: 17, count: 1, index: 0, phase: 'warmup', phaseS: 2 });
    pump(20);
    const result = await p;
    expect(result.runs[0]!.durationS).toBe(15);
    expect(result.runs[0]!.warmupS).toBe(2);
  });

  it('scales the warm-up down for a short run (benchSeconds=1)', async () => {
    const { runner, pump } = setup();
    const p = runner.runOnce(1);
    pump(2);
    const result = await p;
    expect(result.runs[0]!.warmupS).toBeCloseTo(0.2);
    expect(result.runs[0]!.records.length).toBeGreaterThanOrEqual(9);
  });

  it('refuses a second run while one is going', async () => {
    const { runner, pump } = setup();
    const p = runner.runOnce(1);
    expect(() => runner.runOnce(1)).toThrow(/already running/);
    pump(2);
    await p;
    const again = runner.runOnce(1); // fine once the first has finished
    runner.cancel();
    await again;
  });

  it('ignores frames while idle', () => {
    const { runner } = setup();
    expect(() => runner.feed(rec(0))).not.toThrow();
  });
});

describe('BenchRunner.runVariants', () => {
  it('applies each variant in order, warms up and records each, and restores once at the end', async () => {
    const { runner, log, pump } = setup();
    const p = runner.runVariants(2); // warm-up 0.4 s + 2 s per variant
    for (let i = 0; i < 4; i++) pump(2.6);
    const result = await p;
    expect(result.cancelled).toBe(false);
    expect(result.runs.map((r) => r.variant.label)).toEqual(['rows240-track', 'rows480-track', 'rows240-notrack', 'rows480-notrack']);
    for (const r of result.runs) expect(r.records.length).toBeGreaterThanOrEqual(19);
    expect(log).toEqual(['apply:rows240-track', 'apply:rows480-track', 'apply:rows240-notrack', 'apply:rows480-notrack', 'restore']);
    // each variant's frames are its own: indices increase from one variant to the next
    const firsts = result.runs.map((r) => r.records[0]!.index);
    expect([...firsts].sort((a, b) => a - b)).toEqual(firsts);
  });

  it('exposes progress: variant, phase, and elapsed against the total', async () => {
    const { runner, pump } = setup();
    const p = runner.runVariants(1); // 0.2 s warm-up + 1 s per variant: 4.8 s in all
    expect(runner.progress).toMatchObject({ variant: 'rows240-track', index: 0, count: 4, phase: 'warmup', elapsedS: 0 });
    expect(runner.progress!.totalS).toBeCloseTo(4.8);
    pump(0.5);
    expect(runner.progress).toMatchObject({ variant: 'rows240-track', index: 0, phase: 'record' });
    expect(runner.progress!.elapsedS).toBeCloseTo(0.5);
    pump(1);
    expect(runner.progress).toMatchObject({ variant: 'rows480-track', index: 1 });
    expect(runner.progress!.elapsedS).toBeCloseTo(1.5, 0);
    runner.cancel();
    await p;
  });

  it('restores and resolves as cancelled when cancelled partway, keeping the variants already completed', async () => {
    const { runner, log, pump } = setup();
    const p = runner.runVariants(1);
    pump(1.2 + 0.7); // first variant done, second under way
    runner.cancel();
    const result = await p;
    expect(result.cancelled).toBe(true);
    expect(result.runs.map((r) => r.variant.label)).toEqual(['rows240-track']);
    expect(log).toEqual(['apply:rows240-track', 'apply:rows480-track', 'restore']);
    expect(runner.running).toBe(false);
    runner.cancel(); // harmless when idle
    expect(log.filter((l) => l === 'restore').length).toBe(1);
  });

  it('restores even when applying a variant throws, and rejects', async () => {
    const { runner, log, pump } = setup({ applyThrowsAt: 1 });
    const p = runner.runVariants(1);
    const caught = p.then(() => null, (e: unknown) => e);
    pump(1.5);
    expect(String(await caught)).toContain('apply failed');
    expect(log).toEqual(['apply:rows240-track', 'restore']);
    expect(runner.running).toBe(false);
  });
});

describe('BenchRunner with an asynchronous apply (replay restart)', () => {
  it('waits for apply to finish before the warm-up starts, and records nothing meanwhile', async () => {
    const clock = { t: 0 };
    const releases: Array<() => void> = [];
    const log: string[] = [];
    const runner = new BenchRunner({
      now: () => clock.t,
      apply: (v) =>
        new Promise<void>((resolve) => {
          log.push(`apply:${v.label}`);
          releases.push(resolve);
        }),
      restore: () => log.push('restore'),
    });
    let n = 0;
    const pump = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds * 10); i++) {
        clock.t += 100;
        runner.feed(rec(n++));
      }
    };
    const p = runner.runOnce(5); // warm-up 1 s
    pump(3); // apply (the seek) is still pending: these frames are ignored, the warm-up has not begun
    expect(runner.progress).toMatchObject({ phase: 'warmup' });
    releases[0]!();
    await Promise.resolve();
    await Promise.resolve();
    pump(0.9);
    expect(runner.progress!.phaseElapsedS).toBeCloseTo(0.9); // the warm-up clock started when apply finished
    pump(0.2);
    expect(runner.progress!.phase).toBe('record');
    pump(5.2);
    const result = await p;
    expect(result.cancelled).toBe(false);
    expect(result.runs[0]!.records[0]!.index).toBeGreaterThanOrEqual(30 + 9);
    expect(log).toEqual(['apply:run', 'restore']);
  });

  it('cancelling while apply is pending restores and ignores the late result', async () => {
    const releases: Array<() => void> = [];
    const log: string[] = [];
    const runner = new BenchRunner({
      now: () => 0,
      apply: () => new Promise<void>((resolve) => releases.push(resolve)),
      restore: () => log.push('restore'),
    });
    const p = runner.runOnce(1);
    runner.cancel();
    expect((await p).cancelled).toBe(true);
    releases[0]!();
    await Promise.resolve();
    expect(log).toEqual(['restore']);
    expect(runner.running).toBe(false);
  });

  it('rejects, and restores, when the asynchronous apply fails', async () => {
    const log: string[] = [];
    const runner = new BenchRunner({
      now: () => 0,
      apply: () => Promise.reject(new Error('seek failed')),
      restore: () => log.push('restore'),
    });
    await expect(runner.runOnce(1)).rejects.toThrow('seek failed');
    expect(log).toEqual(['restore']);
  });
});
