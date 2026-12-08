# Devlog

Development notes, the reasoning behind decisions, and performance profiling. Technical reference lives in the sibling docs ([ARCHITECTURE](ARCHITECTURE.md)).

## Notes

Milestones in order, with what surprised us.

| Milestone | Shipped |
|---|---|
| M0 | Scaffold: Vite + TS + three.js, ESLint, Vitest, Playwright, Pages deploy |
| M1 | Camera source, low-res target, dither + colour quantise screen pass, per-part toggles |
| M2 | FaceLandmarker tracking, decoupled cadence, One Euro smoothing, self-hosted assets |
| M3 | Decimated face mesh, texture atlas bake, PS1 material (snap, affine, nearest) |
| M3.1 | Brighter faceted face, planar UVs, posterise, single look |
| M3.3 | `authentic-ps1` / `custom-ps1` presets, snap grid, headlight shading |
| M3.2 | 3D head in an orbiting inset, tap to swap |
| M4 | Frame-time overlay, CSV benchmark runs, replay source |

### CI could not check out the repo
- `actions/checkout` failed with "couldn't find remote ref". Cause: repo uses SHA-256 object format, which the action can't fetch.
- Fix: workflows run `git clone --no-checkout` + `git fetch --depth 1 origin $GITHUB_REF` + detached checkout.

### First phone test: a dark mask
- Face read as a dark mask over the camera image.
- Causes: lighting not normalised (frontal surfaces darkened), dense 280-triangle mesh soft at atlas 128.
- Fix: lighting normalised so frontal = 1.0 with a floor; coarser 104-triangle default topology; posterised atlas (16 levels).
- Inner-face brightness vs camera: ~0.80 -> ~0.95–0.97.

### Planar UVs gained less than planned
- Plan: planar front unwrap to give eyes/nose/mouth ~3x more atlas texels.
- Reality: MediaPipe's canonical UVs were already near-frontal -> planar gave 1.24x. Test threshold set to ≥ 1.15x.
- Real cause of the soft face was the dense mesh and darkening, not the UV layout.

### Snap and affine were invisible
- User saw no change toggling vertex snap or affine on the phone.
- Snap: grid = 240 rows -> 1 low-res pixel jump, same size as the pixelation; One Euro smoothing also removes the sub-pixel motion that makes vertices jump.
  - Fix: separate snap grid (`snapRows`, default 120 in `custom-ps1`).
- Affine: needs depth change across a triangle; a frontal face has small, nearly flat triangles and a soft photo texture.
  - Shown instead by the rotating 3D head, where triangles turn side-on. Confirmed visible on Android.

### Dark blocks around the nose
- Flat shading darkened nose-underside facets.
- Cause: light pointed slightly up -> downward facets hit the floor, on top of the real nose shadow already in the baked photo.
- Fix: headlight (light along view direction) + floor 0.9. At depth scale 1.5 no facet drops below 0.92. Topology was fine (no slivers, min angle ≥ 15°).

### Flaky face e2e
- Failed ~1 in 4 full runs.
- Cause: test read mesh bounds in one `page.evaluate`, pixels in a later one; a new tracking result could land between them.
- Fix: read bounds in the same task as the pixel readback. Assertion unchanged.

### Phone feedback on detail and atlas
- Low (104 tris) and mid (280 tris) detail look the same -> low stays default.
- Atlas 256 sharper up close, same as 128 at a distance -> 256 in `custom-ps1`.

### Head view and side turns
- Head follows turns; swap works; affine warp visible on the sides.
- Turning far to the side: atlas loses half the face -> head looks distorted. Accepted for now (see Later work).

### Headless sanity numbers
SwiftShader, CPU delegate, fixture camera. Not representative of phones; only shows where time goes.
- With tracking: ~31 fps, track p50 ~24 ms (blocks the main thread), render CPU ~1.2 ms.
- Without tracking: ~59 fps.
- -> tracking dominates frame time.

### Small things learned
- `rows` above screen height has no effect (pixel factor clamps at 1) -> 240 vs 480 only differs on tall screens.
- MediaPipe ships two wasm builds; only `vision_wasm_internal.*` is used -> shipping only it halves the wasm (~15 MB saved).
- Pattern source has no tracker -> benchmark track columns empty there; use replay.

## Decisions

Format: decision -> why -> trade-off.

| Decision | Why | Trade-off |
|---|---|---|
| Bake the face into a UV atlas, render mesh with object-space UVs | Sampling the camera at the mesh's own screen position reproduces the video; warp and snap would not show | One bake pass per tracking frame |
| Track on the main thread first | GPU delegate in a worker needs OffscreenCanvas WebGL, patchy on iOS | Detection blocks the main thread; revisit after phone benchmarks |
| Decouple tracking rate from render rate | Render stays smooth when detection is slow | Mesh lags video by up to one detection |
| Display-space colour everywhere | Matches PS1 maths on the values the user sees; no gamma surprises | Built-in three materials come out dark -> all custom `RawShaderMaterial` (GLSL3) |
| Decimated landmark topology, precomputed (62 v / 104 t low, 159 v / 280 t mid) | PS1-scale polygon count, stable triangulation, no runtime decimation | Fixed detail levels |
| Vertex snap in low-res NDC, then affine `uv*w / w` | Snap must align to the rendered pixel grid; GLSL ES 3.00 has no `noperspective` | Snap strength tied to grid size -> separate `snapRows` |
| Two presets: `authentic-ps1` (snap 240, atlas 128), `custom-ps1` (snap 120, atlas 256, default) | Authentic values hide some artefacts on modern screens; custom makes them visible | Two looks to document and test |
| Keep per-part toggles (P N D C V A) | Show and measure each artefact on and off | More UI |
| Headlight + floor 0.9 | Baked photo already holds real shading; strong lighting doubles it | Less dramatic facets |
| 3D head in an inset, same low-res target (viewport + scissor) | Dither and quantise apply to both views; affine visible on turning head | Second scene render per frame |
| Inset off by default for pattern source and test pages | Whole-screen pixel tests stay valid | Inset tested in its own spec |
| Generated head shell (298 tris, closed, stitched to the live face ring) | No third-party asset; seam can't open | Crude placeholder until real models |
| Head pose from MediaPipe transform matrix rotation + alignment on rigid landmarks | Keeps expression, removes pose; robust to distance and aspect | Matrix not smoothed -> slight rotation jitter |
| Replay source restarted at every run | Same input frames on every device -> comparable numbers | Needs a clip shipped with the site (WebM + MP4 for Safari) |
| Nearest-rank percentiles over a 300-sample window | Simple, exact sample values | Coarse at small counts |
| Dropped frame = interval > 1.5x rolling median | Works at any refresh rate | Not tied to display vsync |
| GPU time via `EXT_disjoint_timer_query_webgl2`, else CPU only, labelled | Safari lacks the extension; never call `gl.finish()` by default | GPU numbers missing on iOS |
| Self-host MediaPipe wasm + model | No CDN dependency, works offline after load, fixed versions | ~18 MB in the Pages deploy |
| Stretch depth model: Depth Anything V2 Small | Apache-2.0; Base/Large are CC-BY-NC | Lower quality than larger models |

## Profiling

TBD: populated after the replay clip is added and device runs are done.

### What is evaluated
TBD. Planned: per-stage cost (tracking, render CPU, GPU), frame time, render FPS, tracking FPS and dropped frames, on a mid-range Android, an iPhone and a desktop, with identical replay input.

### Cases
TBD. Planned variants per device (`run variants (60 s)`):

| Case | rows | Tracking | Source | Preset |
|---|---|---|---|---|
| rows240-track | 240 | on | replay | custom-ps1 |
| rows480-track | 480 | on | replay | custom-ps1 |
| rows240-notrack | 240 | off | replay | custom-ps1 |
| rows480-notrack | 480 | off | replay | custom-ps1 |

Recorded per run: device, browser, resolution, DPR, delegate, timer mode, power (plugged/battery).

### Results
TBD. Tables per device (p50/p95 ms, FPS, tracking FPS, drops; worst values in bold) and FPS-over-time charts.

### Bottlenecks
TBD.

### Next steps
TBD. Candidate: move tracking to a worker if main-thread detection dominates on phones.

## Later work
- Snapshot button: freeze the face texture and lock the 3D head to it (fixes side-turn distortion).
- User-selectable head models replacing the placeholder shell (no ears needed meanwhile).
- Draggable inset.
- Hair/neck colour from video.
- Tracking in a worker (pending benchmarks).
- Stretch: whole-scene depth with Depth Anything V2 Small, rear camera.
