import { describe, expect, it } from 'vitest';
import { TrackingScheduler } from './cadence';

describe('TrackingScheduler', () => {
  it('runs on the first call when a frame is available', () => {
    const s = new TrackingScheduler({ hz: 30 });
    expect(s.decide(1000, 1)).toBe('run');
  });

  it('never runs twice on the same video frame', () => {
    const s = new TrackingScheduler({ hz: 30 });
    s.markRun(1000, 5);
    expect(s.decide(1100, 5)).toBe('no-new-frame');
    expect(s.decide(5000, 5)).toBe('no-new-frame');
    expect(s.decide(5000, 6)).toBe('run');
  });

  it('throttles to the target rate (30 Hz => ~33.3 ms)', () => {
    const s = new TrackingScheduler({ hz: 30 });
    s.markRun(1000, 1);
    expect(s.decide(1010, 2)).toBe('throttled');
    expect(s.decide(1020, 3)).toBe('throttled');
    expect(s.decide(1034, 4)).toBe('run');
  });

  it('tolerates rAF jitter: a frame arriving a hair early still runs', () => {
    const s = new TrackingScheduler({ hz: 30 });
    s.markRun(1000, 1);
    expect(s.decide(1000 + 1000 / 30 - 1, 2)).toBe('run');
  });

  it('a clock that steps backwards does not stall detection', () => {
    const s = new TrackingScheduler({ hz: 30 });
    s.markRun(5000, 1);
    expect(s.decide(100, 2)).toBe('run');
  });

  it('a 60 Hz caller with a 30 Hz target runs about every other call', () => {
    const s = new TrackingScheduler({ hz: 30 });
    let runs = 0;
    for (let i = 0; i < 600; i++) {
      const now = i * (1000 / 60);
      if (s.decide(now, i) === 'run') {
        s.markRun(now, i);
        runs++;
      }
    }
    expect(runs).toBe(300);
  });

  it('video slower than the target rate: runs once per new video frame', () => {
    const s = new TrackingScheduler({ hz: 30 });
    let runs = 0;
    for (let i = 0; i < 300; i++) {
      const now = i * 10; // 100 Hz caller
      const frame = Math.floor(now / 100); // 10 fps video
      if (s.decide(now, frame) === 'run') {
        s.markRun(now, frame);
        runs++;
      }
    }
    expect(runs).toBe(30);
  });

  it('hz can be changed at runtime and 0 disables the rate limit only when Infinity', () => {
    const s = new TrackingScheduler({ hz: 10 });
    s.markRun(0, 1);
    expect(s.decide(50, 2)).toBe('throttled');
    s.setHz(60);
    expect(s.decide(50, 2)).toBe('run');
    expect(() => s.setHz(0)).toThrow();
    expect(() => s.setHz(-1)).toThrow();
    expect(() => new TrackingScheduler({ hz: NaN })).toThrow();
  });

  describe('timestamps', () => {
    it('are strictly increasing integers even when now repeats or goes backwards', () => {
      const s = new TrackingScheduler({ hz: 30 });
      const out = [100.2, 100.4, 100.4, 99, 250.9, 250.9, 251].map((n) => s.nextTimestamp(n));
      expect(out[0]).toBe(100);
      for (let i = 1; i < out.length; i++) {
        expect(out[i]!).toBeGreaterThan(out[i - 1]!);
        expect(Number.isInteger(out[i]!)).toBe(true);
      }
      expect(out[6]).toBeGreaterThanOrEqual(251);
    });

    it('follow real time when it advances normally', () => {
      const s = new TrackingScheduler({ hz: 30 });
      expect(s.nextTimestamp(1000)).toBe(1000);
      expect(s.nextTimestamp(1033.7)).toBe(1033);
    });
  });

  it('reset allows an immediate run on the same frame id again', () => {
    const s = new TrackingScheduler({ hz: 30 });
    s.markRun(0, 1);
    s.reset();
    expect(s.decide(1, 1)).toBe('run');
  });
});
