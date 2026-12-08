# ps1-ar

PS1-style AR face filter, mobile web first. Vite + TS (strict) + three.js + MediaPipe Tasks Vision. Docs: `docs/` = single source of truth; start at `docs/ARCHITECTURE.md`.

## Rules
- Authorship: repo owner only. No AI/Claude credit anywhere: commits, trailers (`Co-Authored-By`, `Claude-Session`), code, docs, PRs. Local hooks `commit-msg` + `pre-commit` refuse violations.
- Commit msg: short normal line(s), no attribution.
- Branch `ps1-core`. No PR unless asked.
- TDD: failing test first -> impl -> refactor. Pixel behaviour -> Playwright readPixels test.
- Docs: terse, mermaid for flows. New docs in `docs/`, images/video in `docs/assets/`.
- Colour: display space everywhere (`NoColorSpace` textures, `LinearSRGBColorSpace` output, no conversions). Built-in three materials -> come out dark; use `Ps1Material` / RawShaderMaterial GLSL3.

## Commands
```sh
npm ci
npm run dev                  # https LAN URL for phones
npm run build                # tsc + vite build (fetches MediaPipe assets first)
npm run lint && npm run typecheck
npm test                     # Vitest
npm run test:e2e             # Playwright, builds + serves app
npm run test:e2e:tracking    # tracking e2e, own port/outDir
npm run gen:ps1-face         # regen src/face/ps1Face.ts (also gen:face, gen:ps1-head)
npm run screens              # re-take docs/assets/screens/*
```

## Environment traps
- Cloud sandbox: prefix npm scripts w/ `NODE_USE_ENV_PROXY=1` (asset fetch via proxy).
- Playwright: never `playwright install`; preinstalled Chromium. Always `--trace off`.
- Repo uses SHA-256 objects -> `actions/checkout` fails; CI clones w/ `git clone`.
- `public/mediapipe/` gitignored, filled by `npm run assets`.
- Generated files (`canonicalFace.ts`, `ps1Face.ts`, `ps1Head.ts`) committed; edit generator scripts, not outputs.

## Layout
- `src/input` camera / pattern / replay sources
- `src/tracking` FaceLandmarker, cadence, One Euro
- `src/face` face mesh, atlas bake, head model
- `src/render` pipeline, PS1 material, shaders, views/inset
- `src/psx` look parts + presets
- `src/perf` overlay, stats, bench runs, CSV
- `src/ui` lil-gui panel + keys
- `tests/e2e` Playwright specs; `tests/fixtures` face.y4m, replay.webm
