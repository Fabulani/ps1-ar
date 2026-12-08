# ps1-ar

Mobile-first web app that renders the camera feed and your face as a PS1-style 3D model.

## Develop

```sh
npm install
npm run dev
```

Open the https LAN URL printed by Vite on your phone and accept the self-signed certificate.

## Use

The camera feed (front camera, mirrored selfie view) is rendered through a PS1-style pipeline: a low-res
render target (whole-number pixel factor), nearest upscale, 4x4 Bayer dither and colour-level quantising.

- Panel (top right) and keyboard: `1`-`4` presets (Default, Retro, Retro+, Off), `P` pixels, `N` nearest,
  `D` dither, `C` colour levels, `V` vertex snap, `A` affine. The default is Retro+ (240 rows, 32 levels).
- URL parameters: `?source=pattern` uses a built-in animated test pattern instead of the camera;
  `?pattern=flat&grey=128` / `?pattern=ramp` give deterministic inputs; `?preset=RETRO`, `?rows=60`, `?levels=8`
  set the look. `window.__ps1` exposes `{ ready, webgl2, source, lowRes, factor, parts }` for debugging.

## Assets

MediaPipe's WebAssembly runtime and the Face Landmarker model are self-hosted (no CDN at runtime) under
`public/mediapipe/`, which is git-ignored. `npm run assets` (`scripts/fetch-mediapipe-assets.mjs`) fills it: it copies
`node_modules/@mediapipe/tasks-vision/wasm/*` (about 29 MB) and downloads `face_landmarker.task` (3.6 MB, size and SHA-256
checked); it skips files that are already present, and runs automatically before `dev`, `build` and `test:e2e`, so CI and the
Pages deploy get the files from a plain `npm ci && npm run build`. Paths use `import.meta.env.BASE_URL`, so they work under
`/ps1-ar/`. `src/face/canonicalFace.ts` (the canonical face mesh) is generated and committed; regenerate it with
`npm run gen:face`. Licences and sources of third-party material: `THIRD_PARTY.md`.

The tracking debug page is at `debug/tracking.html` (`?delegate=cpu`, `?hz=30`, `?smooth=0`); it draws the landmarks over
the camera and exposes `window.__track`.

## Credits

Look conventions follow the author's psx-filter Godot add-on.

## Test

```sh
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end tests (Playwright: smoke, camera, shader pixel tests, face tracking; builds and serves the app)
npm run test:e2e:tracking   # only the face-tracking e2e, on its own port and build directory (fake camera plays tests/fixtures/face.y4m)
```
