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

## Credits

Look conventions follow the author's psx-filter Godot add-on.

## Test

```sh
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end tests (Playwright: smoke, camera, shader pixel tests; builds and serves the app)
```
