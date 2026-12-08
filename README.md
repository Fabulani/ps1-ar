# ps1-ar

Phone-browser AR that re-renders the camera feed as a 1990s PlayStation game: low resolution, 15-bit colour, dithering, snapping vertices and warping textures. MediaPipe tracks the face; the face becomes a live low-poly PS1 mesh with a baked texture, also shown as a rotating 3D head. Every shader is hand-written GLSL. A frame-time overlay and CSV benchmark runs measure the cost on real devices.

Demo: https://fabulani.github.io/ps1-ar/

## Quickstart

1. Open the demo on a phone (Android Chrome or iOS Safari). Allow the camera.
2. Panel (top left) toggles each PS1 artefact. Keys on desktop: `P` pixels, `N` nearest, `D` dither, `C` colour levels, `V` vertex snap, `A` affine, `M` swap model view, `T` perf overlay.
3. Tap the square (top right) to swap camera and 3D head view.

| URL param | Effect |
|---|---|
| `?preset=authentic\|custom` | Authentic PS1 values or tuned defaults (default `custom`) |
| `?view=model` | Start with the 3D head full screen |
| `?inset=0` | Hide the model inset |
| `?perf=1` | Show the frame-time overlay |
| `?source=replay` | Play the fixed replay clip instead of the camera (benchmarks) |
| `?source=pattern` | Animated test pattern, no camera |
| `?delegate=cpu` | Face tracking on CPU |

Full parameter list: [docs/RENDERING.md](docs/RENDERING.md), [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Build

Node version: `.nvmrc` (CI uses it).

```sh
npm ci
npm run dev      # Vite dev server; open the https LAN URL on a phone, accept the self-signed cert
npm run build    # typecheck + production build into dist/
npm run preview  # serve dist/
```

MediaPipe wasm and model are self-hosted: `npm run assets` copies/downloads them into `public/mediapipe/` (git-ignored); runs automatically before `dev`, `build` and e2e.

### Tests

```sh
npm run lint && npm run typecheck
npm test                    # unit (Vitest)
npm run test:e2e            # end-to-end (Playwright, headless Chromium, fake camera)
npm run test:e2e:tracking   # face-tracking e2e only
```

Details: [docs/TESTING.md](docs/TESTING.md).

## Architecture

| Module | Role |
|---|---|
| `src/input` | Frame sources: camera, test pattern, replay clip |
| `src/tracking` | MediaPipe FaceLandmarker, decoupled cadence, One Euro smoothing |
| `src/face` | Decimated face mesh, texture atlas bake, 3D head model |
| `src/render` | Low-res pipeline, PS1 material and shaders, views and inset |
| `src/psx` | Look parts and presets |
| `src/perf` | Frame probes, overlay, benchmark runs, CSV export |
| `src/ui` | Control panel and keys |

- [Architecture](docs/ARCHITECTURE.md): module map, per-frame data flow
- [Rendering](docs/RENDERING.md): PS1 pipeline, material, presets, views
- [Tracking](docs/TRACKING.md): face tracking, mesh, atlas, head model
- [Performance](docs/PERFORMANCE.md): overlay, metrics, benchmark runs, replay
- [Testing](docs/TESTING.md): unit, e2e, fixtures, CI

## Dev logs

Development notes, the reasoning behind some decisions, and performance profiling: [docs/DEVLOG.md](docs/DEVLOG.md).

## Credits

Look conventions follow the author's psx-filter Godot add-on. Third-party material and licences: [THIRD_PARTY.md](THIRD_PARTY.md).
