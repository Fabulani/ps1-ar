# Performance

Frame-time overlay, metric definitions, benchmark runs, CSV format and replay mode.

Files: `src/perf/*` (`PerfSession.ts` ties it together), `src/input/ReplaySource.ts`, `src/ui/perfControls.ts`.

## Overlay

Open it with any of:
- URL `?perf=1` (also `true`, `on`).
- Key `T` (same as the panel checkbox).
- Panel folder `perf` → checkbox "T overlay".

Bottom-left box, monospace, refreshed at 4 Hz (`OVERLAY_HZ`), never takes pointer events (panel is top-left, the model inset top-right). Example:

```
           p50 / p95
track      9.80 / 14.20 ms
render cpu 0.45 / 0.80 ms
gpu        1.28 / 1.90 ms
frame      16.70 / 17.40 ms
fps 59.8  track fps 29.9  drops 0
timer gpu-timer
```

| Field | Meaning |
|---|---|
| `track`, `render cpu`, `gpu`, `frame` | p50 / p95 in ms over the rolling window; `n/a` while there is no sample |
| `fps` | `1000 / mean frame time` over the window |
| `track fps` | detections per second over the window |
| `drops` | dropped frames inside the window |
| `timer` | `gpu-timer`, or `cpu (no gpu timer)` |
| `bench ...` | only during a run: `<variant> i/n warm-up\|recording s/s \| total s/s` |

## Metrics

All measured in `main.ts`'s loop through `PerfSession.trackStart/trackEnd/renderStart/renderEnd`; the probe is `FrameProbe`.

| Metric | Definition |
|---|---|
| frame (`frame_ms`) | rAF timestamp minus the previous frame's. The first frame has none. |
| track (`track_ms`) | Main-thread time (`performance.now` around `rig.frame(t)`) on frames where a detection ran, i.e. the tracker's detection counter moved. Covers `detectForVideo`, One Euro filtering and copying landmarks into the mesh. Not the geometry rebuild or atlas bake (those run inside `render`). Empty on other frames. |
| render cpu (`render_cpu_ms`) | CPU time of `pipeline.render(t)`: command submission, including the `beforeScene` work (views, geometry rebuild, atlas bake draw). |
| gpu (`gpu_ms`) | GPU time of the same `pipeline.render(t)` span (atlas bake and both passes), from a timer query. Arrives a few frames late; empty in `cpu` timer mode. |
| fps | `1000 * n / sum(frame_ms)` |
| tracking fps | `1000 * detections / sum(frame_ms)` over the same frames |
| dropped | `frame_ms > 1.5 x` rolling median frame time (`DROP_FACTOR`) |
| drops | count of dropped frames (overlay: inside the window; CSV: in the run) |

- Not measured: `HeadRig` / `ModelView.update` (between track and render; only part of `frame_ms`) and the browser's compositing.
- Dropped baseline: p50 of the frame window, needs at least 5 frames, refreshed every 8 frames (a sort per frame would be the probe's biggest cost).
- Percentile method: nearest rank. Value at rank `ceil(p / 100 * n)` (1-based, clamped to 1..n) of the sorted samples. Always a measured value, no interpolation, p0 = minimum, `NaN` without samples. Chosen so a frame time nobody measured is never reported and so it can be reproduced by hand from the CSV.
- Window size: 300 samples (`FrameProbe` `capacity`, `RollingStats` default). Each metric has its own ring: `track` and `gpu` hold their last 300 samples, not 300 frames. fps, tracking fps and drops use the last 300 frames.
- CSV summaries are different: p50, p95 and mean over every recorded frame of the run, not a rolling window.
- Cost of the probe: one record object per frame, ring writes, a sort of the window every 8th frame; no allocation otherwise.

### Timer modes

`GpuTimer` (`EXT_disjoint_timer_query_webgl2`, `TIME_ELAPSED`):

| Mode | When | Effect |
|---|---|---|
| `gpu-timer` | extension available | `gpu_ms` filled. Pool of 4 queries; results polled once per frame, never blocking (no `gl.finish`). A `begin` is skipped if every query is in flight (`skipped`). A disjoint event (power state change, context loss) discards all pending results (`disjoints`). Results older than 16 frames cannot be attached to their record. |
| `cpu` | extension missing (e.g. Safari) | `gpu` is `n/a` / empty; only CPU time around the submit is available. All timer calls are no-ops. |

`render cpu` is not the GPU cost: with a pending GPU queue it can stay small while frames take long.

## Runs

Start from the panel (`perf` folder: `run <N> s`, `run variants (<4N> s)`, `cancel`, read-only progress line) or from code (`window.__ps1.perf`):

| API | Does |
|---|---|
| `run(seconds?)` | One run with the current settings (label `run`) |
| `runVariants(seconds?)` | The four variants below, in order |
| `cancel()` | Stop now, restore settings, resolve `null`; `lastCsv` stays |
| `stats`, `mode`, `running`, `progress`, `lastCsv`, `replay` | read-only state |

Both return the CSV text (or `null` if cancelled) and also download it as `ps1ar-run-<UTC>.csv` or `ps1ar-variants-<UTC>.csv` (`ps1ar-<label>-YYYYMMDDTHHMMSSZ.csv`: label and date only, nothing about the device). A run while another is running throws.

`?benchSeconds=N`: recording length of one run / of each variant. 0.1 to 600; anything else keeps the default `DEFAULT_BENCH_SECONDS = 15`.

### Variants

Each variant is applied on top of the settings at the start of the run (`original`); only the listed fields change.

| Label | Rows | Face tracking |
|---|---|---|
| `rows240-track` | 240 (pixelate forced on) | on |
| `rows480-track` | 480 (pixelate forced on) | on |
| `rows240-notrack` | 240 (pixelate forced on) | off |
| `rows480-notrack` | 480 (pixelate forced on) | off |
| `run` (plain run) | unchanged | unchanged |

- `notrack` = `FaceRig.trackingEnabled = false`: no `detectForVideo`, no mesh update, mesh hidden. It is not a user option nor part of a preset.
- Rows are pixel-factor targets: `factor = clamp(round(screenH / rows), 1, 10)`. On a short screen both row counts give the same factor (below about 360 px of drawing-buffer height both are 1; the e2e test uses a 480 px tall viewport). Check `# run <label> low_res` in the CSV.
- `probe.reset()` before each variant: earlier settings' frame times are no baseline for the next.
- After the plan ends (done, cancelled or failed) parts and tracking are restored once.
- Without a face rig (`?test=` pages) or a non-tracked source (`source=pattern`) the tracking switch has nothing to do: `track_ms` stays empty.

### Warm-up

`warmupFor(durationS) = min(2, durationS / 5)` seconds: 2 s for any run of 10 s or longer, 0.2 s for `benchSeconds=1`. Frames in the warm-up are not recorded. Total time = `variants x (warm-up + benchSeconds)`: defaults give 17 s for a run and 68 s for the variants.

### `BenchRunner` states

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Starting: runOnce or runVariants, begin variant 0
  Starting --> Warmup: apply done (replay restart resolved)
  Warmup --> Record: warm-up time elapsed
  Record --> Starting: duration elapsed, more variants (run saved)
  Record --> Idle: duration elapsed, last variant (restore, resolve)
  Starting --> Idle: apply throws or rejects (restore, reject)
  Starting --> Idle: cancel (restore, cancelled)
  Warmup --> Idle: cancel (restore, cancelled)
  Record --> Idle: cancel (restore, cancelled)
```

- Pure: time comes from an injected clock, frames from `feed(record)` (every rendered frame, from `PerfSession.renderEnd`), settings through `apply` / `restore`.
- Phase changes are checked when a frame arrives, so they land on frame boundaries.
- `Starting`: `PerfSession.apply` resets the probe, sets rows and tracking, notes `low_res` / tracking / parts for the CSV, and, for a replay source, awaits `restart()`.
- `progress` (`variant`, `index`, `count`, `phase`, `phaseElapsedS`, `phaseS`, `elapsedS`, `totalS`) is null while idle.
- A cancelled run resolves `null` from `run()` / `runVariants()`, writes no file and leaves `lastCsv` alone.

## CSV format

Plain text. Comment lines start with `# `. Layout: header comments → per-run comments → column row → data rows of every run → summary block (the last lines).

Header keys, one `# key: value` per line, in this order: `date` (ISO 8601), `user_agent`, `screen` (css px `WxH`), `dpr`, `canvas_css`, `video` (source resolution or `none`), `low_res` (at the start), `preset`, `parts` (JSON), `face_options` (JSON; `null` without a rig), `delegate` (`GPU`, `CPU` or `none`), `timer_mode`, `source` (`camera`, `pattern`, `replay`), `variant` (`run` or `variants`), `warmup_s`, `duration_s`.

Then per run: `# run <label> low_res: WxH`, `# run <label> tracking: on|off`, `# run <label> parts: {json}`.

Columns: `variant,frame,t_ms,frame_ms,track_ms,render_cpu_ms,gpu_ms,detected,dropped`

| Column | Meaning |
|---|---|
| `variant` | label (`run` for a plain run) |
| `frame` | 0-based index within the run |
| `t_ms` | time since the run's first recorded frame |
| `frame_ms` | frame time |
| `track_ms` | tracking step; empty on frames without a detection |
| `render_cpu_ms` | CPU time of `render` |
| `gpu_ms` | empty in `cpu` mode and for frames whose timer result had not arrived (a few at the end, or skipped queries) |
| `detected`, `dropped` | `1` / `0` |

Numbers with 3 decimals. Summary block, per run (`n/a` for non-finite):

```
# summary <label> frame_ms p50= p95= mean= n=
# summary <label> track_ms ...
# summary <label> render_cpu_ms ...
# summary <label> gpu_ms ...
# summary <label> fps= tracking_fps= frames= drops= drop_pct=
```

Example (`source=camera`, one run, 3 frames only to show the shape):

```
# ps1-ar performance run
# date: 2026-01-01T12:00:00.000Z
# user_agent: Mozilla/5.0 (...)
# screen: 390x844
# dpr: 3
# canvas_css: 390x844
# video: 1280x720
# low_res: 234x422
# preset: custom-ps1
# parts: {"pixelate":true,"rows":240}
# face_options: {"detail":"low"}
# delegate: GPU
# timer_mode: gpu-timer
# source: camera
# variant: run
# warmup_s: 2
# duration_s: 15
# run run low_res: 234x422
# run run tracking: on
# run run parts: {"pixelate":true,"rows":240}
variant,frame,t_ms,frame_ms,track_ms,render_cpu_ms,gpu_ms,detected,dropped
run,0,0.000,16.700,,0.420,1.310,0,0
run,1,16.700,16.600,9.800,0.450,1.280,1,0
run,2,33.400,33.500,,0.400,,0,1
# summary run frame_ms p50=16.700 p95=33.500 mean=22.267 n=3
# summary run track_ms p50=9.800 p95=9.800 mean=9.800 n=1
# summary run render_cpu_ms p50=0.420 p95=0.450 mean=0.423 n=3
# summary run gpu_ms p50=1.280 p95=1.310 mean=1.295 n=2
# summary run fps=44.91 tracking_fps=14.97 frames=3 drops=1 drop_pct=33.33
```

(`parts` and `face_options` are the full objects in a real file.)

## Replay mode

A fixed, looping face clip replaces the camera so every device is benchmarked on the same input. `?source=replay`. Treated like the selfie camera: same `<video>` element type, `tracked`, mirrored, face tracking and head model on.

| Aspect | Behaviour |
|---|---|
| Params | `?source=replay`; optional `?replay=<url>` (relative or same-origin http(s) only; anything else is ignored and the default is used) |
| Clip location | `public/replay/face.webm` and/or `public/replay/face.mp4` (served at `<base>replay/face.<ext>`; `<base>` = `/ps1-ar/` in build and preview). `public/replay/` is in git with only a `.gitkeep`: no default clip is committed |
| Codec selection | `replayCandidates`: `.webm` first; `.mp4` first only if the browser cannot play VP8 or VP9 webm but can play H.264 (`avc1.42E01E`). With `?replay=` only that URL is tried. The first URL that loads wins |
| Playback | muted, `playsinline`, looped, `crossOrigin=anonymous`, kept in the DOM at 1x1 px opacity 0 (iOS decodes only attached videos). Resumes on `visibilitychange` / `pageshow` |
| Errors | `Replay clip not found: <url>. Add public/replay/face.webm or pass ?replay=<url>.`; start timeout 15 s; autoplay refusal → "Tap to start" |
| Restart per run | Every run and every variant calls `window.__replay.restart()` (seek to 0, `play()`) in `apply`, and the warm-up starts only after it resolves, so every run begins on the clip's first frame |

The test fixture `tests/fixtures/replay.webm` (640x480, 30 fps, 6 s, VP9, built by `scripts/make-replay-fixture.sh`) is served through a Playwright route in the e2e test, not from `public/`. To benchmark with it by hand: `cp tests/fixtures/replay.webm public/replay/face.webm`.

## How to benchmark a device

1. Build and serve over https: `npm run build && npm run preview` (port 4173, `host: true`; self-signed certificate: accept it on the phone) or `npm run dev`. Open `https://<LAN IP>:4173/ps1-ar/` (preview base `/ps1-ar/`).
2. Put a clip at `public/replay/face.webm` before the build, or pass `?replay=<url>`.
3. Prepare the device: charger or full battery, battery saver off, other tabs and apps closed, screen on, tab in the foreground (background tabs throttle rAF), fixed orientation, let it cool between runs.
4. Open `?source=replay&perf=1` (add `&preset=authentic` to compare presets; `&delegate=cpu` to force CPU tracking). Check the overlay: `timer gpu-timer` or `cpu`, `track` present, `drops` near 0.
5. Panel → `perf` → `run variants`. About 68 s at the default 15 s. Keep the tab in the foreground and do not touch the controls (changing parts mid-run changes the numbers).
6. Take the CSV (browser download; also `window.__ps1.perf.lastCsv`).
7. Check the header: `delegate`, `timer_mode`, `source: replay`, `# run <label> low_res` (rows240 and rows480 should differ), `video`, `dpr`.
8. Read the summary: `frame_ms p95`, `fps`, `drop_pct`; `track_ms` p50 / p95 (budget at 30 Hz is 33 ms of main thread per detection); the `notrack` variants isolate the render cost, `rows480` vs `rows240` the fill cost.
9. Repeat at least 3 times and compare p50 and p95. Compare only runs from the same device, browser, delegate and timer mode.

## See also

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [RENDERING.md](RENDERING.md)
- [TRACKING.md](TRACKING.md)
- [TESTING.md](TESTING.md)
