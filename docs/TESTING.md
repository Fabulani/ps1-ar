# Testing

Unit tests (Vitest), end-to-end tests (Playwright, fake camera and deterministic inputs), commands, the TDD rule and CI.

## Commands

From `package.json`:

| Command | Does |
|---|---|
| `npm ci` | install exact dependencies |
| `npm run dev` | Vite dev server (https, LAN, `base` `/`); `predev` runs `assets` |
| `npm run build` | `tsc --noEmit && vite build` (base `/ps1-ar/`); `prebuild` runs `assets` |
| `npm run preview` | serve `dist/` (https, port 4173) |
| `npm run lint` | `eslint .` |
| `npm run typecheck` | `tsc --noEmit` (strict, `noUncheckedIndexedAccess`; includes `src`, `tests`, configs) |
| `npm test` | `vitest run` (unit) |
| `npm run test:e2e` | `playwright test --trace off`; builds and serves the app itself; `pretest:e2e` runs `assets` |
| `npm run test:e2e:tracking` | `playwright test -c tests/e2e/tracking.config.ts --trace off`; own port and output dir |
| `npm run assets` | fetch MediaPipe wasm and model into `public/mediapipe/` ([TRACKING.md](TRACKING.md#facelandmarker-setup-facetrackerts)) |
| `npm run gen:face`, `gen:ps1-face`, `gen:ps1-head` | regenerate mesh data ([TRACKING.md](TRACKING.md#generator-scripts)) |
| `npm run screens` | re-take the face screenshots into `docs/assets/screens/` (needs `npm run build` first) |

Full local gate, as CI runs it: `npm run lint && npm run typecheck && npm test && npm run build && npm run test:e2e`.

Cloud sandbox notes (from the repo's contributor notes):
- Prefix npm scripts with `NODE_USE_ENV_PROXY=1` so the asset download goes through the proxy.
- Never run `playwright install`: Chromium is preinstalled (`PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers` here). CI is the exception: it installs its own.
- Always pass `--trace off`. The scripts and `playwright.config.ts` (`trace: 'off'`) already do.

## TDD rule

Test first: failing test → implementation → refactor. Pixel behaviour gets a Playwright `readPixels` test. Shader maths has a TypeScript reference (`src/psx/ditherQuantise.ts`, `src/render/ps1Math.ts`); the e2e tests predict pixels with it, so a shader change and its reference change together. See also the colour rule in [RENDERING.md](RENDERING.md#colour-space-policy).

## Unit tests (Vitest)

- Config: `vite.config.ts` → `test: { include: ['src/**/*.test.ts'], environment: 'node' }`. Files sit next to the code (`x.ts` + `x.test.ts`). At the time of writing: 39 files, 459 tests, about 3 s.
- Node environment, no DOM, no GL: logic is kept pure and injected. Fakes in use: `FaceTracker` takes a `createLandmarker` and clock; `GpuTimer` takes a fake GL; `BenchRunner` takes a clock and `apply`/`restore`; `Ps1Pipeline` and `FaceMesh` tests use fake renderers and pipelines with real three.js objects (`Scene`, `Vector2`, buffers).

| Area | Files | Covers |
|---|---|---|
| Config | `config.test.ts` | URL parsing: defaults, source, pattern, grey, presets, per-part overrides, clamps, `inset`/`view`, `replay` same-origin check |
| Look | `psx/parts`, `presets`, `ditherQuantise` | pixel factor, low-res size, `snapGridSize`, toggles; both presets (all values, differences); Bayer table, threshold, quantise, levels |
| Render maths | `render/ps1Math`, `ViewLayout`, `coverFit`, `canvasSize`, `sourceTexture`, `createRenderer` | snap, affine vs perspective UV, half-texel clamp, headlight and flat shade; inset layout, `planView`, hit test; cover fit and `videoToNdc`; DPR clamp; source texture plan; drawing-buffer sizing |
| Render objects | `render/Ps1Pipeline`, `ModelView` | source ownership and dispose, `beforeScene`, views/scissor/viewport plan; orbit, framing distance, snap rows scaling, placeholder |
| Input | `input/cameraError`, `replayClip`, `frameSource` | error mapping to messages and reasons, replay candidate order and messages, mirror rule |
| Tracking | `tracking/FaceTracker`, `cadence`, `oneEuro`, `videoFrameClock` | GPU to CPU fallback (creation and runtime), outcomes, lost handling, stats; scheduler decisions and timestamps; One Euro; frame clock with and without `requestVideoFrameCallback` |
| Face data | `face/canonicalFace`, `ps1Face`, `ps1Head`, `planarUv` | counts, index ranges, manifold checks (edges shared by two triangles, Euler characteristic 2), UV ranges and winding, generator output equals the committed `ps1Head.ts` (`--stdout`) |
| Face runtime | `face/faceGeometry`, `atlasMath`, `FaceAtlas`, `FaceMesh`, `headGeometry`, `HeadModel`, `headColours`, `skinRefresh` | view-space reconstruction, mirror winding, overscan, posterise reference; atlas sizes; topology switch without GPU leaks, re-bake triggers; head-local space and pose removal, shell follow; skin median, refresh timing |
| Perf | `perf/RollingStats`, `FrameProbe`, `GpuTimer`, `BenchRunner`, `csv`, `overlayFormat`, `params` | nearest-rank percentiles, drops, window; timer pool, disjoint handling; run phases, warm-up, cancel, restore; CSV layout and summary; overlay text; `?perf` / `?benchSeconds` |
| UI | `ui/keys` | key to action map |

## End-to-end tests (Playwright)

```mermaid
flowchart LR
  subgraph inputs["Deterministic inputs"]
    FAKE["Chromium fake camera<br/>--use-fake-device-for-media-stream"]
    Y4M["fake camera from file<br/>--use-file-for-fake-video-capture=face.y4m"]
    PAT["source=pattern<br/>flat / ramp / animated"]
    REP["source=replay<br/>replay.webm via page.route"]
  end
  inputs --> APP["built app<br/>npm run build + preview<br/>https, SwiftShader GL"]
  APP --> DBG["window.__ps1<br/>readPixels, parts, face, perf, view, inset"]
  DBG --> SPEC["spec asserts<br/>pixels vs TS reference, state, CSV"]
```

### Setup

- `playwright.config.ts`: `testDir: 'tests/e2e'`, Desktop Chrome, `baseURL https://localhost:4173/ps1-ar/`, `ignoreHTTPSErrors`, `trace: 'off'`. `webServer`: `npm run build && npm run preview -- --strictPort`, `reuseExistingServer: false` (always a fresh build), timeout 120 s.
- Launch args for every spec: `--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream`, `--use-gl=angle`, `--use-angle=swiftshader`, `--enable-unsafe-swiftshader` (software GL, no GPU needed).
- Browser: the preinstalled Chromium (see the notes above). CI runs `npx playwright install --with-deps chromium`.
- `tests/e2e/helpers.ts`: `waitReady` (waits for `window.__ps1.ready`), `grab` (calls `readPixels`, RGBA, origin bottom-left, `at(x, y, ch)`), `PARTS_OFF` / `PARTS_PLAIN_PIXELS` URL fragments.
- Several specs collect `pageerror` and `console` errors and expect none (MediaPipe's `INFO:` lines, logged through `console.error`, are ignored).

### Fake camera and the `.y4m` fixture

- Without a file, Chromium's fake device produces its own test video: enough for "camera source reaches ready", rotation and failure-message specs (`camera.spec.ts`, `smoke.spec.ts`; failures are injected by stubbing `getUserMedia` / `getContext` in `addInitScript`).
- For face specs the fake camera plays `tests/fixtures/face.y4m` through `--use-file-for-fake-video-capture=<path>`: 256x256, 12 frames at 30 fps, looped by Chromium; a public-domain photograph cropped around the face with a small pan so the video is not static (origin and licence: `THIRD_PARTY.md`). Used by `face.spec.ts`, `perf.spec.ts` (the with-a-face test) and `tracking.spec.ts`.
- Face specs force `?delegate=cpu` / `delegate=cpu`: SwiftShader's GPU delegate is unreliable in headless runs. They allow up to 90 s for the first detection.

### Pattern source for deterministic pixels

`?source=pattern&pattern=flat&grey=128&rows=60` with a 320x240 viewport gives factor 4 and an 80x60 target, with a known flat background. Shader specs read the canvas back (`readPixels`) and compare with the TypeScript reference within 1/255. `pattern=ramp` gives static gradients (many levels), `pattern=animated` a moving demo, `mirror=1` mirrors the pattern like the selfie camera. The pattern source is never tracked, so no face is involved. `?test=ps1mesh` additionally draws hand-built meshes through the PS1 material (`window.__ps1mesh.show(spec)`; `tests/e2e/mesh.ts` has a CPU rasteriser that predicts covered cells and barycentrics).

### Replay fixture via route

`replay.spec.ts` serves `tests/fixtures/replay.webm` (640x480, 30 fps, 6 s, VP9, from `scripts/make-replay-fixture.sh`) with `page.route('**/__fixture/replay.webm')`, including `Range` / 206 responses (the video seeks and loops through range requests), and opens `?source=replay&replay=/__fixture/replay.webm&delegate=cpu`. Nothing test-only ships in `dist`; no camera flags are set for this spec. It also covers the missing-clip message and `restart()`.

### Tracking config

`tests/e2e/tracking.config.ts`: only `tracking.spec.ts` (`testMatch`), own port 4174, own build in `node_modules/.tmp/tracking-dist`, results in `node_modules/.tmp/tracking-results`; the web server command is `npm run assets && npx tsc --noEmit && npx vite build --outDir … && npx vite preview --outDir … --port 4174 --strictPort --bypass-lock`; reuses a running server unless `CI`; timeout 180 s. It can run next to `npm run test:e2e` (which also matches `tracking.spec.ts` through its `testDir`) without fighting over port 4173 or `dist/`. The spec sets the fake-camera flags itself and drives `debug/tracking.html?delegate=cpu&hz=30` (state in `window.__track`): 478 landmarks, matrix layout, never more than one detection per presented frame, detection rate follows `hz`.

### Specs

| Spec | Tests | Covers |
|---|---|---|
| `smoke.spec.ts` | 6 | boot, no console errors, keyboard toggles, default preset, WebGL2 missing, shader link failure, throwing GL call |
| `camera.spec.ts` | 5 | fake stream reaches ready, canvas shows video, rotation consistency, permission denied, no camera |
| `shader.spec.ts` | 15 | screen pass: quantisation grid, uniform cells, Bayer pattern vs reference, dither off, levels, pixelate off, nearest off; orientation, mirror, cover fit, `videoToNdc`, fractional DPR |
| `ps1mesh.spec.ts` | 21 | PS1 material: vertex snap, separate snap grid, affine, nearest sampling, display-space colour, Gouraud headlight, flat shading |
| `presets.spec.ts` | 6 | both presets, dropdown, face folder follows, per-part override, keys |
| `view.spec.ts` | 14 | inset rect and frame, dither/quantise in the inset, snap on the model, tap/M/`?view=` swap, drags and outside taps |
| `face.spec.ts` | 8 | tracked face, mesh glued to the picture, not darker than the video, posterise, topology switch without leaks, panel controls, `?view=model` head |
| `replay.spec.ts` | 3 | replay ready/tracked/mesh, missing clip, restart |
| `perf.spec.ts` | 8 | overlay (param, key, position), run CSV, variants and restore, cancel, panel buttons, with-a-face track columns |
| `tracking.spec.ts` | 2 | tracker on the fake camera file, detection rate (own config) |

88 tests in total.

## CI (`.github/workflows`)

| Workflow | Trigger | Steps |
|---|---|---|
| `ci.yml` (`CI`) | every push and pull request | checkout via `git clone` → `actions/setup-node@v4` (`.nvmrc`, npm cache) → `npm ci` → `lint` → `typecheck` → `npm test` → `npm run build` → `npx playwright install --with-deps chromium` → `npm run test:e2e` |
| `pages.yml` (`Deploy to GitHub Pages`) | push to `main` or `ps1-core`; manual | checkout via `git clone` → setup-node → `npm ci` → `npm run build` → `configure-pages` → `upload-pages-artifact` (`dist`) → `deploy-pages`. No tests. Permissions `contents: read`, `pages: write`, `id-token: write`; concurrency group `pages` without cancel |

Why `git clone` instead of `actions/checkout`: the repository uses SHA-256 object format, which `actions/checkout` cannot fetch. The workflows run:

```sh
git clone --no-checkout "https://x-access-token:${TOKEN}@github.com/${GITHUB_REPOSITORY}.git" .
git fetch --depth 1 origin "$GITHUB_REF"
git checkout --detach FETCH_HEAD
```

`git clone` detects the object format from the remote; `TOKEN` is `github.token`. `npm run test:e2e:tracking` is not a separate CI step: `test:e2e` already includes `tracking.spec.ts`.

## See also

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [RENDERING.md](RENDERING.md)
- [TRACKING.md](TRACKING.md)
- [PERFORMANCE.md](PERFORMANCE.md)
