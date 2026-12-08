import { describe, expect, it } from 'vitest';
import { FrameProbe } from './FrameProbe';

/** Feed `n` frames of `ms` each starting after `t`; returns the new t. Every `every`-th frame (if set) carries a detection of `trackMs`. */
function feed(p: FrameProbe, t: number, n: number, ms: number, opts: { every?: number; trackMs?: number; renderMs?: number } = {}): number {
  for (let i = 0; i < n; i++) {
    t += ms;
    const detect = opts.every !== undefined && i % opts.every === 0;
    p.record(t, detect ? (opts.trackMs ?? 4) : null, opts.renderMs ?? 2);
  }
  return t;
}

describe('FrameProbe records', () => {
  it('needs two timestamps for a frame time: the first call returns null, the next ones records', () => {
    const p = new FrameProbe();
    expect(p.record(1000, null, 2)).toBeNull();
    const r = p.record(1016.5, null, 1.5)!;
    expect(r.t).toBe(1016.5);
    expect(r.frameMs).toBeCloseTo(16.5);
    expect(r.renderCpuMs).toBe(1.5);
    expect(r.trackMs).toBeNull();
    expect(r.gpuMs).toBeNull();
    expect(r.detected).toBe(false);
    expect(r.dropped).toBe(false);
  });

  it('sets trackMs and detected only on frames where a detection ran', () => {
    const p = new FrameProbe();
    p.record(0, null, 1);
    const a = p.record(16, 5.5, 1)!;
    const b = p.record(32, null, 1)!;
    expect(a.detected).toBe(true);
    expect(a.trackMs).toBe(5.5);
    expect(b.detected).toBe(false);
    expect(b.trackMs).toBeNull();
    expect(p.snapshot().track.count).toBe(1); // frames without a detection do not dilute the tracking statistics
    expect(p.snapshot().frame.count).toBe(2);
  });

  it('numbers frames by call, so the index handed to the GPU timer matches the record', () => {
    const p = new FrameProbe();
    expect(p.nextIndex).toBe(0);
    p.record(0, null, 1);
    expect(p.nextIndex).toBe(1);
    expect(p.record(16, null, 1)!.index).toBe(1);
  });
});

describe('FrameProbe dropped frames', () => {
  it('flags a frame longer than 1.5x the rolling median frame time', () => {
    const p = new FrameProbe();
    let t = feed(p, 0, 30, 16);
    t += 25; // 1.56 x 16
    expect(p.record(t, null, 1)!.dropped).toBe(true);
    t += 23; // 1.44 x 16
    expect(p.record(t, null, 1)!.dropped).toBe(false);
    t += 16;
    expect(p.record(t, null, 1)!.dropped).toBe(false);
    expect(p.snapshot().drops).toBe(1);
    expect(p.dropsTotal).toBe(1);
  });

  it('flags nothing until there is a baseline', () => {
    const p = new FrameProbe();
    p.record(0, null, 1);
    expect(p.record(16, null, 1)!.dropped).toBe(false);
    expect(p.record(116, null, 1)!.dropped).toBe(false); // 100 ms, but only two frames seen
  });

  it('the window forgets old drops, the total does not', () => {
    const p = new FrameProbe({ capacity: 20 });
    let t = feed(p, 0, 30, 16);
    t += 100;
    p.record(t, null, 1);
    expect(p.snapshot().drops).toBe(1);
    feed(p, t, 25, 16);
    expect(p.snapshot().drops).toBe(0);
    expect(p.dropsTotal).toBe(1);
  });
});

describe('FrameProbe rates', () => {
  it('render FPS is 1000 / mean frame time', () => {
    const p = new FrameProbe();
    feed(p, 0, 100, 20);
    expect(p.snapshot().fps).toBeCloseTo(50);
  });

  it('tracking FPS is detections per second of the window', () => {
    const p = new FrameProbe();
    p.record(0, null, 1);
    feed(p, 0, 120, 20, { every: 2 }); // 20 ms frames, a detection every 40 ms = 25 per second
    expect(p.snapshot().trackingFps).toBeCloseTo(25, 0);
  });

  it('is NaN (not a number) before any frame', () => {
    const s = new FrameProbe().snapshot();
    expect(s.fps).toBeNaN();
    expect(s.trackingFps).toBeNaN();
    expect(s.frame.p50).toBeNaN();
  });
});

describe('FrameProbe GPU times', () => {
  it('attaches a late GPU result to the record of its frame and feeds the gpu statistics', () => {
    const p = new FrameProbe();
    p.record(0, null, 1);
    const a = p.record(16, null, 1)!;
    p.record(32, null, 1);
    p.setGpu(a.index, 3.25);
    expect(a.gpuMs).toBe(3.25);
    expect(p.snapshot().gpu.p50).toBe(3.25);
    expect(p.snapshot().gpu.count).toBe(1);
  });

  it('ignores a result for a frame that is no longer remembered or never had a record', () => {
    const p = new FrameProbe();
    p.record(0, null, 1);
    const a = p.record(16, null, 1)!;
    feed(p, 16, 40, 16);
    p.setGpu(a.index, 9);
    p.setGpu(9999, 9);
    expect(a.gpuMs).toBeNull();
    expect(p.snapshot().gpu.count).toBe(0);
  });
});

describe('FrameProbe.reset', () => {
  it('forgets the statistics (a new variant starts clean) but keeps the clock so the next frame has a frame time', () => {
    const p = new FrameProbe();
    const t = feed(p, 0, 50, 16, { every: 2 });
    p.reset();
    const s = p.snapshot();
    expect(s.frame.count).toBe(0);
    expect(s.drops).toBe(0);
    expect(p.dropsTotal).toBe(0);
    const r = p.record(t + 30, null, 1);
    expect(r).not.toBeNull();
    expect(r!.frameMs).toBeCloseTo(30);
  });
});
