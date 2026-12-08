# Architecture

Module map, startup order and per-frame data flow of ps1-ar.

## Purpose

Mobile-first web app that re-renders the camera feed as a 1990s PlayStation game. A frame source (camera, replay clip or test pattern) is drawn into a low-resolution render target together with a live, decimated face mesh (MediaPipe FaceLandmarker landmarks, camera pixels baked into a small atlas) and, in an inset, an orbiting low-poly head. A final pass upscales the target to the canvas with Bayer dither and per-channel colour quantisation. Stack: Vite, TypeScript (strict), three.js (raw GLSL ES 3.00 shaders), `@mediapipe/tasks-vision`, lil-gui. Everything runs on the main thread, in one rAF loop.

## Module map

```mermaid
flowchart TD
  main["main.ts<br/>wiring, rAF loop, window.__ps1"]
  config["config.ts<br/>parseConfig (URL params)"]

  subgraph input["src/input"]
    FS["FrameSource (interface)"]
    Cam["CameraSource"]
    Pat["PatternSource"]
    Rep["ReplaySource"]
  end

  subgraph tracking["src/tracking"]
    FT["FaceTracker"]
    Sched["TrackingScheduler (cadence.ts)"]
    Clock["VideoFrameClock"]
    OE["OneEuroFilterArray"]
  end

  subgraph face["src/face"]
    FR["FaceRig"]
    FM["FaceMesh"]
    FA["FaceAtlas"]
    FG["faceGeometry.ts"]
    HR["HeadRig"]
    HM["HeadModel"]
    Gen["ps1Face.ts / ps1Head.ts / canonicalFace.ts<br/>(generated data)"]
  end

  subgraph render["src/render"]
    CR["createRenderer"]
    PP["Ps1Pipeline"]
    PM["Ps1Material"]
    MV["ModelView"]
    VL["ViewLayout.ts"]
    Sh["shaders/*.glsl"]
  end

  subgraph psx["src/psx"]
    Parts["parts.ts (PsxParts)"]
    Presets["presets.ts"]
    DQ["ditherQuantise.ts (reference)"]
  end

  subgraph perf["src/perf"]
    PS["PerfSession"]
    BR["BenchRunner"]
    FP["FrameProbe + RollingStats"]
    GT["GpuTimer"]
    OV["Overlay"]
    CSV["csv.ts"]
  end

  subgraph ui["src/ui"]
    Ctl["Controls (lil-gui + keys)"]
    FC["faceControls / perfControls"]
    St["status.ts"]
  end

  subgraph debug["src/debug*, debug/"]
    Dbg["debug.ts (window.__ps1 types)"]
    Mesh["debug/meshTest.ts (?test=ps1mesh)"]
    TP["debug/trackingPage.ts"]
  end

  main --> config
  main --> CR
  main --> FS
  main --> PP
  main --> MV
  main --> FR
  main --> HR
  main --> PS
  main --> Ctl
  main --> FC
  main --> St
  main --> Dbg
  config --> Parts
  config --> Presets
  config --> VL
  Presets --> Parts
  Cam -.implements.-> FS
  Pat -.implements.-> FS
  Rep -.implements.-> FS
  PP --> FS
  PP --> Parts
  PP --> DQ
  PP --> VL
  PP --> Sh
  FR --> FT
  FR --> FM
  FR --> PP
  FT --> Sched
  FT --> Clock
  FT --> OE
  FM --> FA
  FM --> FG
  FM --> PM
  FM --> Gen
  FM --> PP
  FA --> Sh
  PM --> Sh
  MV --> PM
  HR --> HM
  HR --> FR
  HR --> MV
  HM --> PM
  HM --> Gen
  PS --> BR
  PS --> FP
  PS --> GT
  PS --> OV
  PS --> CSV
  Ctl --> Presets
  Mesh --> PP
  TP --> FT
```

Notes:
- Dashed = implements. `src/psx/ditherQuantise.ts` and `src/render/ps1Math.ts` are TypeScript reference implementations of the shader maths; the e2e pixel tests predict pixels with them. Shaders must stay equivalent.
- `FaceMesh` and the `?test=ps1mesh` page hook into the pipeline through `Ps1Pipeline.beforeScene` callbacks; the pipeline does not know about faces.
- `FaceRig` owns the tracker and mesh; `HeadRig` only reads from `FaceRig` (landmarks, pose matrix, atlas) and feeds `HeadModel`.
- `PerfSession` takes everything it needs through `PerfSessionDeps` (parts getter/setter, tracking switch, low-res size); it does not import the pipeline.
- `src/debug.ts` only holds types and the `Window` augmentation for `window.__ps1`; the object itself is built at the end of `run()` in `main.ts`.
- `debug/tracking.html` is a second Vite entry (`vite.config.ts`: `rollupOptions.input`) used by `tests/e2e/tracking.spec.ts`; query `delegate=cpu`, `hz=30`, `smooth=0`.

## Modules

| Module | Responsibility | Key files |
|---|---|---|
| `src/` (root) | URL config, wiring, rAF loop, debug surface | `main.ts`, `config.ts`, `debug.ts` |
| `src/input` | Pixel sources behind one interface (`kind`, `tracked`, `element`, `mirror`, `dynamic`); camera errors mapped to messages | `FrameSource.ts`, `CameraSource.ts`, `PatternSource.ts`, `ReplaySource.ts`, `cameraError.ts`, `replayClip.ts` |
| `src/tracking` | FaceLandmarker (GPU then CPU), detection cadence on new video frames, One Euro smoothing | `FaceTracker.ts`, `cadence.ts`, `videoFrameClock.ts`, `oneEuro.ts` |
| `src/face` | Decimated face mesh in view space, atlas bake, live head (face + shell), skin colour | `FaceRig.ts`, `FaceMesh.ts`, `FaceAtlas.ts`, `faceGeometry.ts`, `atlasMath.ts`, `planarUv.ts`, `HeadRig.ts`, `HeadModel.ts`, `headGeometry.ts`, `headColours.ts`, `skinRefresh.ts`; generated: `canonicalFace.ts`, `ps1Face.ts`, `ps1Head.ts` |
| `src/render` | Low-res target, two-pass pipeline, PS1 material and shaders, views and inset, model view | `Ps1Pipeline.ts`, `Ps1Material.ts`, `ps1Math.ts`, `ViewLayout.ts`, `ModelView.ts`, `createRenderer.ts`, `canvasSize.ts`, `coverFit.ts`, `sourceTexture.ts`, `shaders/*.glsl` |
| `src/psx` | Look parts (`PsxParts`), pixel factor maths, presets, dither/quantise reference | `parts.ts`, `presets.ts`, `ditherQuantise.ts` |
| `src/perf` | Per-frame probe, rolling percentiles, GPU timer query, overlay, benchmark runner, CSV | `PerfSession.ts`, `FrameProbe.ts`, `RollingStats.ts`, `GpuTimer.ts`, `BenchRunner.ts`, `Overlay.ts`, `csv.ts`, `params.ts` |
| `src/ui` | lil-gui panel (look, face, perf folders), keyboard shortcuts, full-screen status message | `Controls.ts`, `faceControls.ts`, `perfControls.ts`, `keys.ts`, `status.ts` |
| `src/debug`, `debug/` | Test-only pages: mesh shader test page, tracking debug page | `src/debug/meshTest.ts`, `src/debug/trackingPage.ts`, `debug/tracking.html` |
| `scripts/` | Asset fetch, mesh generators, fixture and screenshot tooling | see [TRACKING.md](TRACKING.md#generator-scripts) |

## Per-frame data flow

One `requestAnimationFrame` loop (`loop` in `main.ts`). Order inside a frame is fixed.

```mermaid
sequenceDiagram
  autonumber
  participant L as rAF loop (main.ts)
  participant P as PerfSession
  participant R as FaceRig
  participant T as FaceTracker
  participant MP as FaceLandmarker
  participant M as FaceMesh
  participant V as ModelView / HeadRig
  participant PL as Ps1Pipeline
  participant A as FaceAtlas
  participant G as GPU

  L->>P: trackStart()
  L->>R: frame(t)
  R->>T: update(video, t)
  Note over T: VideoFrameClock: new video frame?<br/>TrackingScheduler: interval elapsed (default 30 Hz)?
  alt detection due
    T->>MP: detectForVideo(video, timestamp)
    MP-->>T: 478 landmarks + pose matrix
    T->>T: One Euro filter (in place)
    T-->>R: "detected"
    R->>M: update(landmarks): copy, mark geometry + bake dirty
  else no new frame / throttled / not ready
    T-->>R: skipped outcome
    Note over R,M: face lost (>300 ms) → mesh.clear()
  end
  L->>P: trackEnd()
  opt inset on
    L->>V: model.update(t, aspect)
    Note over V: frameHooks → HeadRig.frame:<br/>head.update(face), atlas/shading sync,<br/>skin readback (max 1/s, after a bake)
  end
  L->>P: renderStart() (GPU query begin)
  L->>PL: render(t)
  PL->>PL: layout(), source.update(), source texture
  PL->>PL: beforeScene[0]: setViews + model.sync
  PL->>M: beforeScene[1]: FaceMesh.sync
  M->>M: rebuild view-space geometry if dirty
  M->>A: bake(renderer, sourceTexture, videoUv) if due
  A->>G: atlas draw (RGBA8 target)
  PL->>G: pass 1: views into low-res target
  PL->>G: pass 2: screen pass (dither + quantise)
  L->>P: renderEnd(t)
  P->>P: GpuTimer.poll, FrameProbe.record, BenchRunner.feed
```

Details:
- `FaceRig.frame` returns at once if the tracker does not exist yet (async creation), there is no video (`pattern` source), or tracking is switched off (`trackingEnabled`, used by the `notrack` benchmark variants).
- `FaceTracker.update` outcomes: `detected`, `no-face`, `no-new-frame`, `throttled`, `not-ready`, `error`. The mesh is fed only on `detected`; `mesh.clear()` runs when `tracker.face` is null (no face for `lostAfterMs` = 300 ms).
- `beforeScene` order: the callback registered in `main.ts` (views, model look) is pushed before `FaceRig` is built, so it runs first; `FaceMesh.sync` second. The atlas bake therefore happens before the low-res target is bound.
- `HeadRig` only runs when the inset is on (`model.update` is skipped otherwise). Its work is outside the `track` and `render cpu` metrics (it is inside `frame`).
- On any exception in the loop or a shader compile error: `fail()` shows the status message, disposes rig, model and pipeline, and stops the loop.
- Metric definitions: [PERFORMANCE.md](PERFORMANCE.md). Pass details: [RENDERING.md](RENDERING.md). Tracker details: [TRACKING.md](TRACKING.md).

## Startup

```mermaid
flowchart TD
  A["main.ts loads<br/>find canvas#app"] --> B["parseConfig(location.search)<br/>parsePerfParams, ?mirror"]
  B --> C["createRenderer(canvas)<br/>WebGL2 context, resize listeners"]
  C -->|no WebGL2| E1["status: needs WebGL2 + Reload"]
  C --> D["start(): openSource()"]
  D -->|"source=pattern"| S1["PatternSource(pattern, grey, 640x480, mirror)"]
  D -->|"source=replay"| S2["ReplaySource.create(replay)"]
  D -->|"default"| S3["CameraSource.create()"]
  S1 --> F["run(source)"]
  S2 --> F
  S3 -->|CameraError| E2["status + Retry<br/>(playBlocked: Tap to start)"]
  S3 --> F
  F --> G["new Ps1Pipeline(renderer, source, parts)<br/>first render() compiles shaders"]
  G --> H["new ModelView (icosahedron placeholder)<br/>viewState {view, inset}"]
  H --> I["createControls (lil-gui, keys)<br/>beforeScene hook, tap handlers"]
  I --> J["new FaceRig(pipeline, source, options)<br/>unless ?test=…"]
  J --> K["new HeadRig(rig, renderer, model, mirror=true)<br/>only if source.tracked"]
  K --> L["new PerfSession + addPerfControls"]
  L --> M["requestAnimationFrame(loop)<br/>window.__ps1 = debug"]
```

Details:
- Real order differs slightly from "source, renderer": the renderer is created first (a failure there needs no camera), then the source is opened.
- `parseConfig` (pure, unit-tested): `source` (`camera` default, `pattern`, `replay`), `replay` URL (same-origin or relative only, via `sameOriginUrl`), `pattern`, `grey`, `preset`, per-part overrides, `delegate=cpu`, `test`, `inset`, `view`. Full table: [RENDERING.md](RENDERING.md#url-parameters). Perf params (`perf`, `benchSeconds`) are parsed apart in `src/perf/params.ts`.
- `?test=ps1mesh` skips `FaceRig`/`HeadRig` and installs `debug/meshTest.ts` before `window.__ps1` is published.
- `openSource` errors: `CameraError` with `reason` (`denied`, `no-camera`, `busy`, `unsupported`, `timeout`, `videoError`, `playBlocked`, `unknown`). `playBlocked` keeps the opened source (`pending`); the "Tap to start" button calls `play()` inside the click handler.
- Camera: `getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } })`; `facing` falls back to `'user'` if the browser reports none; `mirror` is true for `'user'`.
- Window `resize` / `orientationchange` → `applyDrawingSize`: pixel ratio fixed at 1, drawing buffer = `round(css * min(dpr, 2))` (`MAX_DPR = 2`).
- Self-hosted MediaPipe assets: `npm run assets` (run by `predev`, `prebuild`, `pretest:e2e`) fills `public/mediapipe/` (git-ignored). Vite `base` is `/ps1-ar/` for build and preview, `/` for dev.

## See also

- [RENDERING.md](RENDERING.md)
- [TRACKING.md](TRACKING.md)
- [PERFORMANCE.md](PERFORMANCE.md)
- [TESTING.md](TESTING.md)
