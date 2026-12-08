import { describe, expect, it, vi } from 'vitest';
import { FaceTracker, type Delegate, type DetectionResult, type LandmarkerLike } from './FaceTracker';
import type { VideoLike } from './videoFrameClock';

const N = 478;

function result(opts: { face?: boolean; x?: number; matrix?: boolean } = {}): DetectionResult {
  const { face = true, x = 0.5, matrix = true } = opts;
  if (!face) return { faceLandmarks: [], facialTransformationMatrixes: [] };
  return {
    faceLandmarks: [Array.from({ length: N }, (_, i) => ({ x: x + i * 1e-4, y: 0.25, z: -0.01 }))],
    facialTransformationMatrixes: matrix
      ? [{ rows: 4, columns: 4, data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, -40, 1] }]
      : [],
  };
}

interface Harness {
  tracker: FaceTracker;
  video: VideoLike;
  nextFrame(): void;
  calls: { ts: number }[];
  landmarker: LandmarkerLike & { next: DetectionResult | Error };
  created: Delegate[];
  clock: { t: number };
}

async function make(
  cfg: Partial<Parameters<typeof FaceTracker.create>[0]> = {},
  failGpu = false,
): Promise<Harness> {
  const calls: { ts: number }[] = [];
  const created: Delegate[] = [];
  const clock = { t: 0 };
  const landmarker = {
    next: result() as DetectionResult | Error,
    detectForVideo(_v: unknown, ts: number) {
      calls.push({ ts });
      clock.t += 7; // pretend detection costs 7 ms
      if (this.next instanceof Error) throw this.next;
      return this.next;
    },
    close: vi.fn(),
  };
  const tracker = await FaceTracker.create({
    hz: 30,
    smoothing: false,
    createLandmarker: async (d) => {
      created.push(d);
      if (d === 'GPU' && failGpu) throw new Error('no gpu');
      return landmarker;
    },
    clock: () => clock.t,
    ...cfg,
  });
  const video: VideoLike = { readyState: 4, videoWidth: 256, videoHeight: 256, currentTime: 0 };
  return { tracker, video, nextFrame: () => (video.currentTime += 1 / 30), calls, landmarker, created, clock };
}

describe('FaceTracker creation', () => {
  it('uses the GPU delegate when it works', async () => {
    const h = await make();
    expect(h.tracker.delegate).toBe('GPU');
    expect(h.created).toEqual(['GPU']);
  });

  it('falls back to CPU when GPU creation fails', async () => {
    const h = await make({}, true);
    expect(h.tracker.delegate).toBe('CPU');
    expect(h.created).toEqual(['GPU', 'CPU']);
    expect(h.tracker.gpuError?.message).toBe('no gpu');
  });

  it('forceCpu never tries the GPU', async () => {
    const h = await make({ forceCpu: true });
    expect(h.created).toEqual(['CPU']);
    expect(h.tracker.delegate).toBe('CPU');
  });

  it('rejects when CPU creation fails too', async () => {
    await expect(
      FaceTracker.create({
        createLandmarker: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
  });
});

describe('FaceTracker.update scheduling', () => {
  it('detects on a new frame and never twice on the same frame', async () => {
    const h = await make();
    h.nextFrame();
    expect(h.tracker.update(h.video, 1000)).toBe('detected');
    expect(h.tracker.update(h.video, 1100)).toBe('no-new-frame');
    expect(h.tracker.update(h.video, 1200)).toBe('no-new-frame');
    expect(h.calls).toHaveLength(1);
  });

  it('throttles to the target rate', async () => {
    const h = await make({ hz: 10 });
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    h.nextFrame();
    expect(h.tracker.update(h.video, 1050)).toBe('throttled');
    expect(h.tracker.update(h.video, 1101)).toBe('detected');
    expect(h.calls).toHaveLength(2);
  });

  it('hands strictly increasing timestamps to the detector even if the clock stalls or steps back', async () => {
    const h = await make({ hz: Infinity });
    for (const now of [1000, 1000, 999.5, 1000.2, 2000]) {
      h.nextFrame();
      h.tracker.update(h.video, now);
    }
    const ts = h.calls.map((c) => c.ts);
    expect(ts).toHaveLength(5);
    for (let i = 1; i < ts.length; i++) expect(ts[i]!).toBeGreaterThan(ts[i - 1]!);
    expect(ts[4]).toBe(2000);
  });

  it('does nothing while the video has no data yet', async () => {
    const h = await make();
    h.video.readyState = 1;
    h.nextFrame();
    expect(h.tracker.update(h.video, 1000)).toBe('not-ready');
    h.video.readyState = 4;
    h.video.videoWidth = 0;
    expect(h.tracker.update(h.video, 1000)).toBe('not-ready');
    expect(h.calls).toHaveLength(0);
  });
});

describe('FaceTracker results', () => {
  it('copies landmarks (478 x 3) and the 4x4 matrix into reusable typed arrays', async () => {
    const h = await make();
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    const f = h.tracker.face!;
    expect(f.landmarks).toBeInstanceOf(Float32Array);
    expect(f.landmarks.length).toBe(N * 3);
    expect(f.landmarks[0]).toBeCloseTo(0.5, 6);
    expect(f.landmarks[1]).toBeCloseTo(0.25, 6);
    expect(f.landmarks[2]).toBeCloseTo(-0.01, 6);
    expect(f.landmarks[(N - 1) * 3]).toBeCloseTo(0.5 + (N - 1) * 1e-4, 5);
    expect(f.matrix).toBeInstanceOf(Float32Array);
    expect(Array.from(f.matrix!.slice(12))).toEqual([3, 4, -40, 1]);
    expect(f.timestampMs).toBe(1000);
    expect(h.tracker.ageMs(1250)).toBe(250);
  });

  it('reports the video aspect (width / height) of the frame that produced the face', async () => {
    const h = await make();
    h.video.videoWidth = 640;
    h.video.videoHeight = 480;
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    expect(h.tracker.face!.aspect).toBeCloseTo(4 / 3, 9);
    h.video.videoWidth = 480;
    h.video.videoHeight = 640;
    h.nextFrame();
    h.tracker.update(h.video, 1100);
    expect(h.tracker.face!.aspect).toBeCloseTo(0.75, 9);
  });

  it('matrix is null when the model returns none', async () => {
    const h = await make();
    h.landmarker.next = result({ matrix: false });
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    expect(h.tracker.face!.matrix).toBeNull();
  });

  it('keeps the last face between runs and reports lost after lostAfterMs without a face', async () => {
    const h = await make({ lostAfterMs: 300 });
    expect(h.tracker.lost).toBe(true);
    expect(h.tracker.face).toBeNull();
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    expect(h.tracker.lost).toBe(false);

    h.landmarker.next = result({ face: false });
    h.nextFrame();
    expect(h.tracker.update(h.video, 1100)).toBe('no-face');
    expect(h.tracker.lost).toBe(false);
    expect(h.tracker.face).not.toBeNull();
    expect(h.tracker.face!.timestampMs).toBe(1000);

    h.nextFrame();
    h.tracker.update(h.video, 1250);
    expect(h.tracker.lost).toBe(false);
    h.nextFrame();
    h.tracker.update(h.video, 1301);
    expect(h.tracker.lost).toBe(true);
    expect(h.tracker.face).toBeNull();
    expect(h.tracker.isLost(1301)).toBe(true);
    expect(h.tracker.isLost(1299)).toBe(false);

    h.landmarker.next = result();
    h.nextFrame();
    h.tracker.update(h.video, 1400);
    expect(h.tracker.lost).toBe(false);
  });

  it('smooths landmarks with the One Euro filter when enabled, and restarts after the face was lost', async () => {
    const h = await make({ smoothing: { minCutoff: 1, beta: 0, dCutoff: 1 }, lostAfterMs: 200 });
    h.landmarker.next = result({ x: 0.2 });
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    expect(h.tracker.face!.landmarks[0]).toBeCloseTo(0.2, 6);
    h.landmarker.next = result({ x: 0.8 });
    h.nextFrame();
    h.tracker.update(h.video, 1034);
    const smoothed = h.tracker.face!.landmarks[0]!;
    expect(smoothed).toBeGreaterThan(0.2);
    expect(smoothed).toBeLessThan(0.5);

    // lose the face, then re-acquire elsewhere: no smear from the old position
    h.landmarker.next = result({ face: false });
    h.nextFrame();
    h.tracker.update(h.video, 1300);
    h.landmarker.next = result({ x: 0.9 });
    h.nextFrame();
    h.tracker.update(h.video, 1400);
    expect(h.tracker.face!.landmarks[0]).toBeCloseTo(0.9, 6);
  });

  it('raw landmarks pass through unchanged with smoothing off', async () => {
    const h = await make({ smoothing: false });
    h.landmarker.next = result({ x: 0.2 });
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    h.landmarker.next = result({ x: 0.8 });
    h.nextFrame();
    h.tracker.update(h.video, 1100);
    expect(h.tracker.face!.landmarks[0]).toBeCloseTo(0.8, 6);
  });
});

describe('FaceTracker stats', () => {
  it('records per-detection CPU time and reports it through the hook', async () => {
    const seen: number[] = [];
    const h = await make({ onDetection: (s) => seen.push(s.durationMs) });
    for (let i = 0; i < 3; i++) {
      h.nextFrame();
      h.tracker.update(h.video, 1000 + i * 40);
    }
    const s = h.tracker.stats;
    expect(s.detections).toBe(3);
    expect(s.withFace).toBe(3);
    expect(s.lastMs).toBe(7);
    expect(s.avgMs).toBe(7);
    expect(s.maxMs).toBe(7);
    expect(s.delegate).toBe('GPU');
    expect(seen).toEqual([7, 7, 7]);
  });

  it('exposes the detection count as a cheap getter (read every frame by the perf probe), equal to stats.detections', async () => {
    const h = await make();
    expect(h.tracker.detectionCount).toBe(0);
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    expect(h.tracker.detectionCount).toBe(1);
    h.tracker.update(h.video, 1001); // no new video frame: no detection
    expect(h.tracker.detectionCount).toBe(1);
    expect(h.tracker.detectionCount).toBe(h.tracker.stats.detections);
  });

  it('counts skips', async () => {
    const h = await make({ hz: 10 });
    h.nextFrame();
    h.tracker.update(h.video, 1000);
    h.tracker.update(h.video, 1010); // same frame
    h.nextFrame();
    h.tracker.update(h.video, 1020); // throttled
    expect(h.tracker.stats.skippedNoFrame).toBe(1);
    expect(h.tracker.stats.skippedThrottle).toBe(1);
  });
});

describe('FaceTracker errors and lifecycle', () => {
  it('a detection error is reported, not thrown, and counted', async () => {
    const h = await make({ forceCpu: true });
    h.landmarker.next = new Error('bad frame');
    h.nextFrame();
    expect(h.tracker.update(h.video, 1000)).toBe('error');
    expect(h.tracker.stats.errors).toBe(1);
    expect(h.tracker.lastError?.message).toBe('bad frame');
    h.landmarker.next = result();
    h.nextFrame();
    expect(h.tracker.update(h.video, 1100)).toBe('detected');
  });

  it('switches to CPU if the GPU delegate throws before ever producing a result', async () => {
    const h = await make();
    expect(h.tracker.delegate).toBe('GPU');
    h.landmarker.next = new Error('gl lost');
    h.nextFrame();
    expect(h.tracker.update(h.video, 1000)).toBe('error');
    h.nextFrame();
    expect(h.tracker.update(h.video, 1100)).toBe('not-ready'); // swapping
    await h.tracker.whenIdle();
    expect(h.tracker.delegate).toBe('CPU');
    expect(h.created).toEqual(['GPU', 'CPU']);
    h.landmarker.next = result();
    h.nextFrame();
    expect(h.tracker.update(h.video, 1200)).toBe('detected');
  });

  it('dispose closes the landmarker and stops detecting', async () => {
    const h = await make();
    h.tracker.dispose();
    expect(h.landmarker.close).toHaveBeenCalled();
    h.nextFrame();
    expect(h.tracker.update(h.video, 1000)).toBe('not-ready');
    expect(h.calls).toHaveLength(0);
  });
});
