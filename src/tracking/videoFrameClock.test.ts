import { describe, expect, it } from 'vitest';
import { VideoFrameClock, type VideoLike } from './videoFrameClock';

function fakeVideo(withRvfc: boolean) {
  let cb: ((now: number, meta: { presentedFrames: number }) => void) | null = null;
  const v = {
    readyState: 4,
    videoWidth: 256,
    videoHeight: 256,
    currentTime: 0,
    cancelled: 0,
    ...(withRvfc
      ? {
          requestVideoFrameCallback(fn: (now: number, meta: { presentedFrames: number }) => void) {
            cb = fn;
            return 1;
          },
          cancelVideoFrameCallback() {
            v.cancelled++;
            cb = null;
          },
        }
      : {}),
  };
  return { v: v as VideoLike & { currentTime: number; cancelled: number }, fire: (n: number) => cb?.(0, { presentedFrames: n }), armed: () => cb !== null };
}

describe('VideoFrameClock', () => {
  it('uses presentedFrames from requestVideoFrameCallback and re-arms after each callback', () => {
    const { v, fire, armed } = fakeVideo(true);
    const clock = new VideoFrameClock(v);
    const first = clock.id;
    expect(armed()).toBe(true);
    fire(10);
    expect(clock.id).toBe(10);
    expect(armed()).toBe(true);
    fire(11);
    expect(clock.id).toBe(11);
    expect(clock.id).not.toBe(first);
  });

  it('id is stable between callbacks', () => {
    const { v, fire } = fakeVideo(true);
    const clock = new VideoFrameClock(v);
    fire(3);
    expect(clock.id).toBe(clock.id);
    v.currentTime = 5; // ignored when rVFC is available
    expect(clock.id).toBe(3);
  });

  it('falls back to currentTime without requestVideoFrameCallback', () => {
    const { v } = fakeVideo(false);
    const clock = new VideoFrameClock(v);
    v.currentTime = 1.5;
    expect(clock.id).toBe(1.5);
    v.currentTime = 1.5;
    expect(clock.id).toBe(1.5);
    v.currentTime = 1.6;
    expect(clock.id).toBe(1.6);
  });

  it('dispose cancels the pending callback', () => {
    const { v } = fakeVideo(true);
    const clock = new VideoFrameClock(v);
    clock.dispose();
    expect(v.cancelled).toBe(1);
  });
});

describe('VideoFrameClock.hasFrame', () => {
  it('is false until the first requestVideoFrameCallback fires, always true for the currentTime fallback', () => {
    const a = fakeVideo(true);
    const clock = new VideoFrameClock(a.v);
    expect(clock.hasFrame).toBe(false);
    a.fire(1);
    expect(clock.hasFrame).toBe(true);
    expect(new VideoFrameClock(fakeVideo(false).v).hasFrame).toBe(true);
  });
});
