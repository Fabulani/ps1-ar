import { FaceTracker, LANDMARK_COUNT } from '../tracking/FaceTracker';
import type { TrackingDebug } from './trackingDebug';

// Debug page for the face tracker: camera -> FaceTracker -> overlay + window.__track. Not part of the app UI.
const params = new URLSearchParams(location.search);
const hz = Number(params.get('hz') ?? 30);
const forceCpu = params.get('delegate') === 'cpu';
const smoothing = params.get('smooth') === '0' ? false : undefined;

const video = document.getElementById('cam') as HTMLVideoElement;
const overlay = document.getElementById('overlay') as HTMLCanvasElement;
const out = document.getElementById('out') as HTMLPreElement;

const debug: TrackingDebug = {
  ready: false,
  delegate: null,
  faces: 0,
  landmarksCount: 0,
  detections: 0,
  withFace: 0,
  lastMs: 0,
  avgMs: 0,
  framesPresented: 0,
  duplicateRuns: 0,
  allInRange: true,
  matrixOk: true,
  error: null,
};
window.__track = debug;

function fail(e: unknown): void {
  debug.error = e instanceof Error ? e.message : String(e);
  out.textContent = `error: ${debug.error}`;
}

/** Independent frame counter (not the tracker's), used to prove detection never runs twice on one frame. */
function countFrames(): void {
  const cb = () => {
    debug.framesPresented++;
    video.requestVideoFrameCallback(cb);
  };
  video.requestVideoFrameCallback(cb);
}

function drawOverlay(lm: Float32Array | null): void {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = w;
    overlay.height = h;
  }
  const ctx = overlay.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  if (!lm) return;
  ctx.fillStyle = '#4f8';
  for (let i = 0; i < LANDMARK_COUNT; i++) ctx.fillRect(lm[i * 3]! * w - 1, lm[i * 3 + 1]! * h - 1, 2, 2);
}

async function main(): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
  video.srcObject = stream;
  await video.play();
  countFrames();

  const tracker = await FaceTracker.create({ hz, forceCpu, smoothing });
  debug.delegate = tracker.delegate;
  debug.ready = true;

  let lastRunFrames = -1;
  let lastReport = 0;
  const loop = (now: number): void => {
    const before = tracker.stats.detections;
    const outcome = tracker.update(video, now);
    debug.delegate = tracker.delegate;
    if (tracker.stats.detections !== before) {
      if (debug.framesPresented === lastRunFrames) debug.duplicateRuns++;
      lastRunFrames = debug.framesPresented;
      const face = outcome === 'detected' ? tracker.face : null;
      const s = tracker.stats;
      debug.detections = s.detections;
      debug.withFace = s.withFace;
      debug.lastMs = s.lastMs;
      debug.avgMs = s.avgMs;
      debug.faces = face ? 1 : 0;
      debug.landmarksCount = face ? face.landmarks.length / 3 : 0;
      if (face) {
        const lm = face.landmarks;
        for (let i = 0; i < LANDMARK_COUNT; i++) {
          const x = lm[i * 3]!;
          const y = lm[i * 3 + 1]!;
          if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1 && Number.isFinite(lm[i * 3 + 2]!))) debug.allInRange = false;
        }
        const m = face.matrix;
        if (!m || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) debug.matrixOk = false;
      }
      drawOverlay(face?.landmarks ?? null);
    }
    if (now - lastReport > 500) {
      lastReport = now;
      out.textContent = JSON.stringify({ ...debug, lost: tracker.lost, stats: tracker.stats }, null, 1);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

main().catch(fail);
