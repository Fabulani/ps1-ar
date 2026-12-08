# Tracking

From video frame to landmarks to the decimated face mesh, the baked face atlas and the live head model; plus the generator scripts behind the mesh data.

Files: `src/tracking/*`, `src/face/*`, `scripts/gen-*.mjs`, `scripts/fetch-mediapipe-assets.mjs`.

## Data flow

```mermaid
flowchart LR
  V["video element<br/>(camera or replay)"] --> CL["VideoFrameClock<br/>+ TrackingScheduler"]
  CL -->|due| DET["FaceLandmarker.detectForVideo<br/>VIDEO mode, 1 face"]
  DET --> LM["478 landmarks<br/>+ 4x4 pose matrix"]
  LM --> OE["One Euro filter<br/>(landmarks only)"]
  OE --> TF["TrackedFace<br/>landmarks, matrix, aspect, timestampMs"]
  TF --> FMU["FaceMesh.update<br/>copy landmarks, mark dirty"]
  FMU --> GEO["faceGeometry<br/>view-space positions + normals<br/>glued to the camera picture"]
  FMU --> UVB["videoTexCoords<br/>landmark x, 1 - y"]
  V -.texture.-> BK
  UVB --> BK["FaceAtlas.bake<br/>planar UVs, overscan 1.04,<br/>posterise"]
  BK --> AT["atlas RGBA8<br/>64 / 128 / 256"]
  GEO --> FM3["face mesh<br/>Ps1Material in scene3d"]
  AT --> FM3
  TF --> HM["HeadModel.update<br/>head-local points + pose"]
  AT --> HM
  AT --> SK["skinColourFromAtlas<br/>median, max 1 read/s"]
  SK --> HM
  HM --> MVW["ModelView<br/>orbiting head"]
```

## FaceLandmarker setup (`FaceTracker.ts`)

- Package `@mediapipe/tasks-vision`, loaded with a dynamic `import()` (keeps it out of the main chunk and out of unit tests).
- Options: `runningMode: 'VIDEO'`, `numFaces: 1`, `outputFaceBlendshapes: false`, `outputFacialTransformationMatrixes: true`.
- Self-hosted assets under the Vite base URL: `<base>mediapipe/wasm` (`FilesetResolver.forVisionTasks`) and `<base>mediapipe/face_landmarker.task`. Nothing is fetched from a CDN at runtime.
- `npm run assets` (`scripts/fetch-mediapipe-assets.mjs`, idempotent; hooked into `predev`, `prebuild`, `pretest:e2e`, `pretest:e2e:tracking`):
  - copies `node_modules/@mediapipe/tasks-vision/wasm/*` to `public/mediapipe/wasm/`, skipping the `_module_` variants (about 15 MB, only needed with `useModule`);
  - copies the package `LICENSE` / `NOTICE` to `LICENSE.txt` / `NOTICE.txt` next to the wasm;
  - downloads `face_landmarker.task` (float16, v1, 3,758,596 bytes) from `storage.googleapis.com/mediapipe-models/...`, size and SHA-256 verified, 3 attempts, written via a `.part` file.
  - `public/mediapipe/` is git-ignored.
- Delegate: `FaceTracker.create` tries `GPU` first (unless `?delegate=cpu`), and falls back to `CPU` if creation throws. The reason is kept in `gpuError`.
- Runtime fallback: if `detectForVideo` throws on the GPU delegate before any detection has ever succeeded (and CPU was not forced), the tracker closes the landmarker and builds a CPU one (`switchToCpu`); `update()` returns `not-ready` while that is pending. After the first success errors are only counted (`stats.errors`, `lastError`).
- If creation fails altogether (assets missing, WASM blocked) `FaceRig` stores `error`, logs a warning, and the app keeps showing the camera without the face.
- e2e uses `delegate=cpu`: SwiftShader's GPU delegate is unreliable in headless runs.

## Cadence and clock

Detection is decoupled from rendering: `FaceRig.frame` calls `tracker.update(video, now)` every rendered frame; it returns immediately when nothing is due. `detectForVideo` is synchronous and blocks the main thread; its duration is recorded.

```
update(video, now):
  readyState < 2 or size 0                     → 'not-ready'
  !clock.hasFrame                              → 'no-new-frame'
  scheduler.decide(now, clock.id):
      never ran                                → run
      frame id == last run's frame id          → 'no-new-frame'
      elapsed < interval - tolerance           → 'throttled'   (elapsed >= 0)
      else                                     → run
```

| Piece | Behaviour |
|---|---|
| `VideoFrameClock` | `requestVideoFrameCallback` re-armed on every callback; `id` = `presentedFrames`. Fallback without it: `video.currentTime`. `hasFrame` is false until the first callback. A new video element resets the scheduler. |
| `TrackingScheduler` | Target `hz` (default 30 via `DEFAULT_TRACKING_HZ`; panel "tracking Hz" 5..60; must be > 0). `interval = 1000 / hz`. `tolerance = min(1 ms, interval / 4)`: a frame slightly early still runs, so rAF jitter does not halve the rate. A clock that went backwards (`elapsed < 0`) does not stall. |
| Timestamp | `nextTimestamp(now) = max(floor(now), last + 1)`: integer ms, strictly increasing (MediaPipe rejects non-increasing timestamps in VIDEO mode). |
| Never twice per frame | Detection never runs twice on the same presented video frame (`tests/e2e/tracking.spec.ts` asserts `duplicateRuns == 0`). |
| Lost | No face for `lostAfterMs` (300 ms) → `tracker.face` is null → `mesh.clear()`. A face seen again after being lost resets the filter (no smear from the old position). |

`TrackerStats` (window `STATS_WINDOW = 60` detections): `detections`, `withFace`, `skippedNoFrame`, `skippedThrottle`, `errors`, `lastMs`, `avgMs`, `maxMs`, `delegate`.

## Smoothing (One Euro)

`OneEuroFilterArray` over all `478 * 3` landmark floats, in place, time in seconds (`now / 1000`).

```
dx     = (x - prev) / dt                        // dt = seconds since last sample
dxHat += alpha(dCutoff, dt) * (dx - dxHat)
cutoff = minCutoff + beta * |dxHat|
y     += alpha(cutoff, dt) * (x - y)
alpha(c, dt) = 1 / (1 + tau / dt),  tau = 1 / (2 pi c)
```

- Defaults `DEFAULT_LANDMARK_SMOOTHING = { minCutoff: 2, beta: 20, dCutoff: 1 }` (normalised image coordinates at about 30 Hz; beta is large because the units are small).
- "smoothing" option off → `SMOOTHING_OFF = { minCutoff: 10000, beta: 0, dCutoff: 1 }` (alpha about 0.9995 at 30 Hz: practically pass-through).
- Only landmarks are filtered. The pose matrix is copied raw.
- A sample that does not advance time returns the last output.

`TrackedFace` (reused objects, copy if you keep a result): `landmarks` `Float32Array(478*3)` (x, y in 0..1 of the video with y down, z on the x scale, smaller = closer), `matrix` 16 floats column-major or null, `aspect` = video width / height, `timestampMs`.

## Face mesh

### Decimated topologies (`ps1Face.ts`, generated)

| `detail` | Vertices | Triangles | Note |
|---|---|---|---|
| `low` (default) | 62 | 104 | also the face of the head model |
| `mid` | 159 | 280 | |
| canonical (source) | 468 | 898 | `canonicalFace.ts`, not drawn |

- Each vertex follows one face landmark (`landmarkIndices`, 0..467; iris landmarks 468..477 are unused); triangles are counter-clockwise seen from the front.
- Switching `detail` rebuilds the geometry (old GPU buffers disposed) and the atlas bake geometry, then re-bakes from the current face.
- Indices: `faceIndices(face, mirror)` swaps two corners per triangle when the picture is mirrored, so the winding stays counter-clockwise on screen. Rewritten in place when the mirror flag changes.

### View-space reconstruction (`faceGeometry.ts`)

The mesh must stay glued to the face in the camera picture, so each vertex is placed on the viewing ray through the landmark's picture point; only the depth along the ray is free.

```
ndc      = videoToNdc(x, y, fit)                       // same cover-fit crop + mirror as the background pass
fw       = |lm[454].x - lm[234].x|                     // face width, fraction of video width
w        = fw > 0.02 ? fw : 0.3                        // FALLBACK_FACE_WIDTH
d0       = clamp(0.15 * p00 * fit.scale.x / (2 * w), 0.25, 20)       // base distance, REFERENCE_FACE_WIDTH_M = 0.15
mPerUnit = 0.15 / w
depth    = max(0.2 * d0, d0 + lm.z * mPerUnit * depthScale)
view     = ( ndc.x * depth / p00,  ndc.y * depth / p11,  -depth )    // camera looks down -z
```

- `p00`, `p11` = elements 0 and 5 of `camera3d.projectionMatrix`. The projected position equals the landmark's picture position exactly, whatever the depth.
- Depth only adds clip-space `w` variation, so the affine warp shows and normals lean with the face; it never moves the mesh on screen.
- `depthScale` default `DEFAULT_DEPTH_SCALE = 1.5` (panel 0..4, step 0.05; 1 = real face proportions). The `0.2 * d0` floor keeps every vertex in front of the camera.
- Normals: area-weighted vertex normals from the screen-counter-clockwise triangles; zero-length → `(0, 0, 1)`.
- Rebuild happens on a new result, or when `scale.x, scale.y, mirror, p00, p11, depthScale` changed (resize, rotation, slider).
- `bounds` (NDC box of the mesh) is kept for tests.

## Planar UVs and atlas bake

### Planar UVs (`planarUv.ts`)

Canonical MediaPipe UVs are a polar unwrap that gives eyes, nose and mouth very few texels. Instead a vertex's UV is its canonical frontal position (x right, y up, cm) scaled uniformly (aspect kept) so the 36-point `FACE_OVAL` fits `[0,1]` with `PLANAR_UV_MARGIN = 0.03`, centred on both axes. Origin bottom-left, like the video texture, so the atlas is the upright picture. Written into `ps1Face.ts` by the generator.

### Bake (`FaceAtlas.ts`, `atlasBake.*.glsl`)

- Target: square RGBA8 `WebGLRenderTarget`, `NearestFilter`, no mips, no depth, `NoColorSpace`. Sizes `ATLAS_SIZES = [64, 128, 256]`, default `DEFAULT_ATLAS_SIZE = 256`; presets pick 128 or 256.
- Each decimated triangle is drawn over its UV footprint: `gl_Position.xy = uv * 2 - 1`, and the fragment samples the camera texture at the vertex's video coordinate `(x, 1 - y)` of the unmirrored texture. The atlas is the live camera image, flattened. Triangles are drawn `DoubleSide`.
- Overscan: `ATLAS_OVERSCAN = 1.04`. Both the UV footprint and the video coordinates are grown about their own centroids, so the UV-to-video mapping stays locally affine and the texels at the border that a nearest lookup would reach are filled.
- Untouched texels hold `CLEAR_BYTES = (128, 115, 107)` (posterised like the rest).
- Posterise (`posterise`, `posteriseLevels`): in the bake fragment shader, `c = floor(c * (n - 1) + 0.5) / (n - 1)` per channel, no dither. `n = posteriseLevels(on, levels)`: off → 256 (unchanged); on → `round(levels)` clamped 2..256, default 16, panel 4..32. Reference: `posteriseByte` in `atlasMath.ts`.
- When: after each `detected` result, and after changes of detail, atlas size or posterise levels (`bakeDue`). Resizing the atlas resets the `bakes` counter and loses contents until the next bake. The mesh is drawn only once a bake exists (`showMesh && baked`).
- The 3D mesh and the head read the atlas nearest-sampled (`texelFetch`) through `Ps1Material` ([RENDERING.md](RENDERING.md)).
- `FaceAtlas.read(renderer)` reads RGBA bytes back (row 0 = bottom); used by skin sampling and tests.

## Head model (`HeadModel.ts`, `HeadRig.ts`)

The model view shows a live low-poly head: the `low` face (62 vertices, 104 triangles, textured with the same atlas) closed by a static skull / ears / neck shell (`ps1Head.ts`, generated: 89 vertices, 194 triangles). Total 151 vertices, 298 triangles. Both parts use `Ps1Material` (snap, affine, flat shading, headlight apply).

### Shell

- The face's boundary is one loop of 18 landmarks (`ring`, starting at landmark 10); the shell attaches to it using the same vertices, so the model is a closed 2-manifold and the seam never opens.
- Shell triangle ids share one number space: below `SHELL_ID_BASE = 1024` a face landmark, else shell vertex `id - 1024`.
- Materials per shell vertex: skin 0, hair 1 (top and back, above `earLineY`), neck 2. Each triangle takes the majority material of its shell corners (ties: lowest id). Colours come from a 4x4 `DataTexture` (one texel column per material; shell triangles are drawn from separate corners so each has a solid colour).
- Shell vertices follow the live face boundary partly: each takes inverse-distance-weighted displacement (3 nearest ring vertices) of the live ring from neutral, scaled by an influence that falls linearly from 1 at the ring to 0 at `SHELL_FOLLOW_RADIUS = 8` cm.

### Head-local space (`headGeometry.ts`)

Head-local = MediaPipe canonical space (cm, +y up, +z towards the viewer, x right in the picture) with the pose removed and the expression kept.

```
P  = (x, -y / aspect, -z)                       // image-space landmarks → camera-like axes, picture-width units
R  = rotation of the pose matrix (col-major 4x4: scale divided out, Gram-Schmidt)
Q  = R^T (P - centroid(P)) / s + centroid(canonical)      // centroids and spread s over HEAD_RIGID_LANDMARKS
```

- `HEAD_RIGID_LANDMARKS` (24 stiff points: forehead, temples, eye corners, nose bridge) centre and scale the live face onto the canonical one, whatever the camera distance or video aspect; an open mouth or raised brows stay visible as offsets.
- Needs only the rotation and the video `aspect`; inverting the 4x4 would need camera intrinsics the result does not carry.
- Frames without a pose matrix are ignored (last pose and expression stay). The object is hidden until the first usable frame.
- The object's quaternion is the pose; it rotates about the skull centre `PS1_HEAD.center = (0, 2.7, -4.7)` cm, which sits at the origin, so an orbiting camera needs no offset (`ModelView.setModel(obj, radius, new Vector3())`).
- Scale `DEFAULT_HEAD_SCALE = 0.1` model units per cm; `radius = 18.77 cm * 0.1`.

### Mirroring

`mirror` defaults to true (`HeadRig` passes `true`; there is no config option): selfie-style.
- Pose: `poseRotation(matrix, mirror)` reflects across x = 0 (`S R S`, `S = diag(-1, 1, 1)`): quaternion `y` and `z` negate, yaw and roll flip, pitch stays.
- Geometry: the object's x scale is `-0.1` (negative scale; three.js flips the winding). The rotation alone would turn an unmirrored face the mirrored way.
- `setMirror` flips an existing pose in place (`S R S` is its own inverse).

### Per-frame sync (`HeadRig.frame`, runs from `ModelView.frameHooks`)

- New `face.timestampMs` → `head.update(face)`.
- Atlas texture or size changed (preset, atlas size option) → `head.setAtlas`.
- `flatShading` / `lighting` options changed → `head.setFlatShading` / `setLighting`. The head is always flat-shaded at construction.

### Skin colour refresh (`skinRefresh.ts`, `headColours.ts`)

- Read back from the atlas (GPU readback stalls the pipeline): `skinRefreshDue` = atlas has baked, `bakes` differs from the last read (it restarts at 0 on resize, so a "changed" test), and at least `SKIN_REFRESH_MS = 1000` ms since the last read.
- Colour = per-channel median of texels in a square of half-size `max(1, round(size * 0.02))` around 9 landmarks, at their planar UV: `SKIN_SAMPLE_LANDMARKS = [50, 280, 117, 346, 187, 411, 151, 108, 337]` (cheeks, cheekbones, forehead). The median ignores shadows, highlights, glasses. Texels with alpha 0 are skipped; empty → `DEFAULT_SKIN_RGB = (200, 150, 125)`.
- Neck = skin x 0.85 (`neckColour`). Hair = fixed `DEFAULT_HAIR_RGB = (60, 40, 30)`; not sampled from the camera.
- Result is exposed as `window.__ps1.head.skin`.

## Generator scripts

Generated files are committed; edit the generator, not the output. Node 22.18+ imports the TypeScript sources directly (`.nvmrc` pins Node 26).

| Command | Script | Produces | Notes |
|---|---|---|---|
| `npm run gen:face` | `scripts/gen-canonical-face.mjs` | `src/face/canonicalFace.ts` (468 vertices, 898 triangles, canonical cm positions, UVs) | Downloads MediaPipe `canonical_face_model.obj` unless `--obj <file>`; `--out <file>`. Validates counts and that `v` ↔ `vt` pairing is one-to-one (OBJ numbers them differently), reorders UVs per vertex. Apache-2.0 header kept. |
| `npm run gen:ps1-face` | `scripts/gen-ps1-face.mjs` | `src/face/ps1Face.ts`: `low` and `mid` topologies, planar UVs | `--check` prints counts and smallest angle without writing. Deterministic. |
| `npm run gen:ps1-head` | `scripts/gen-ps1-head.mjs` | `src/face/ps1Head.ts`: shell, ring, materials, centre, radius | `--stdout` prints the file (the unit test `ps1Head.test.ts` compares it with the committed one); `--check` prints counts. |
| `npm run assets` | `scripts/fetch-mediapipe-assets.mjs` | `public/mediapipe/` | See above. |
| `scripts/make-replay-fixture.sh` | ffmpeg | `tests/fixtures/replay.webm` | 640x480, 30 fps, 6 s, VP9, from `tests/fixtures/face.y4m` with a scripted slow pan, zoom and small rotation (all with a 6 s period, so it loops without a jump). Needs ffmpeg. |
| `npm run screens` | `scripts/take-screens.mjs` | `docs/assets/screens/face-128.png`, `face-256.png`, `face-off.png` | Needs a production build first (`npm run build`). Phone-like viewport 390x540 at DPR 2, CPU delegate, fake camera playing `face.y4m`, panel hidden. |

`gen-ps1-face` method (per topology; `PARAMS` hold the tunables):
1. Pick landmarks: the face oval (every `ovalStride`-th point), key features (eyes, brows, nose, lips; `KEY_LANDMARKS`) thinned by `featureSpacing`, then interior points by farthest-point sampling (`interiorSpacing`) up to `targetVertices`.
2. Triangulate in the canonical frontal plane (x, y cm) with 2D Delaunay (Bowyer-Watson). The frontal plane is close to what the camera sees; the canonical polar UVs would give slivers.
3. Drop triangles outside the face oval. Vertices are added greedily and only kept if no angle falls below `minAngleDeg`.
4. Emit counter-clockwise triangles (the canonical winding).
5. UVs: `planarUv`.

| `PARAMS` | `ovalStride` | `targetVertices` | `featureSpacing` | `interiorSpacing` | `minAngleDeg` | Result |
|---|---|---|---|---|---|---|
| `mid` | 1 | 170 | 0.7 | 0.9 | 18 | 159 v / 280 t |
| `low` | 2 | 75 | 1.0 | 1.8 | 15 | 62 v / 104 t |

`gen-ps1-head` method: boundary loop of the `low` face (the ring); fit a piecewise ellipsoid (face width, 1.2 widths deep, crown 5.5 cm above the hairline, base 2 cm above the chin) and push ring vertices onto it; build a grid with one column per ring vertex sliding along great circles to the back pole (`rowT = [0.22, 0.45, 0.68, 0.87]`) plus a fan; replace patches with a wedge ear each side and a neck stub; assign materials; re-check that the mesh is a closed 2-manifold.

## See also

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [RENDERING.md](RENDERING.md)
- [PERFORMANCE.md](PERFORMANCE.md)
- [TESTING.md](TESTING.md)
