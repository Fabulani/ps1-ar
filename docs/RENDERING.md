# Rendering

How the PS1 look is made: low-res target, screen pass, PS1 material, colour-space policy, look parts and presets, views and inset.

Files: `src/render/Ps1Pipeline.ts`, `Ps1Material.ts`, `ps1Math.ts`, `ViewLayout.ts`, `ModelView.ts`, `shaders/*.glsl`, `src/psx/parts.ts`, `presets.ts`, `ditherQuantise.ts`.

## Render passes

```mermaid
flowchart LR
  SRC["FrameSource<br/>video or canvas"] --> TEX["source texture<br/>Video/CanvasTexture<br/>LinearFilter, NoColorSpace"]
  TEX --> BAKE["FaceMesh.sync (beforeScene)<br/>atlas bake into RGBA8 atlas"]
  BAKE -.atlas texture.-> V
  TEX --> V
  subgraph P1["Pass 1: low-res target (RGBA8, Nearest, depth buffer)"]
    V["views, in order<br/>background quad, 3D scenes, inset frame"]
  end
  V --> T["lowRes target<br/>ceil(drawingBuffer / factor)"]
  T --> P2["Pass 2: screen pass<br/>cell = floor(gl_FragCoord / factor)<br/>nearest or bilinear fetch<br/>Bayer 4x4 + quantise"]
  P2 --> C["canvas#app<br/>drawing buffer"]
```

Details:
- Per frame `Ps1Pipeline.render(t)`: `layout()` (factor and target size) → `source.update(t)` → source texture current → `beforeScene` callbacks (views, material look, atlas bake; these may render into their own targets) → pass 1 → pass 2.
- Pass 1 target: `WebGLRenderTarget`, RGBA / UnsignedByte, `NearestFilter`, no mips, depth buffer, no stencil.
- Background pass: a single full-screen triangle `(-1,-1) (3,-1) (-1,3)` (`fullscreen.vert.glsl`). UV = `(pos*0.5+0.5 - 0.5) * uUvScale + 0.5`, x flipped when `uMirror = 1`. `uUvScale = coverFit(srcAspect, targetAspect)` (CSS `object-fit: cover`): source wider than target → `(dst/src, 1)`, else `(1, src/dst)`.
- Source texture plan (`sourceTexture.ts`): `skip` (no frame yet), `hold` (size momentarily 0, keep last), `create`, `recreate` (canvas size changed; canvas textures are immutable), `reuse`.
- Renderer: `antialias: false`, `alpha: false`, `autoClear = false`, pixel ratio 1, no tone mapping.

## Low-res target and pixel factor

```
screenH = drawingBuffer.height            // round(cssH * min(dpr, 2))
factor  = pixelate ? clamp(round(screenH / rows), 1, 10) : 1      // pixelFactor()
low.w   = max(1, ceil(screenW / factor))
low.h   = max(1, ceil(screenH / factor))                          // lowResSize()
```

- `rows` default 240. Example: 1280x720 buffer → factor 3 → 427x240.
- `round` is `Math.round` (halves up). `MIN_FACTOR = 1`, `MAX_FACTOR = 10`. Non-finite → 1.
- `ceil` means the target can overhang the canvas by up to `factor - 1` pixels at the top and right. Cell (0,0) sits at the canvas bottom-left, so overhang is top/right.
- `pixelate` off: factor 1, target = drawing buffer size.
- Panel ranges: `rows` 60..720. URL `?rows=N` accepts any positive integer.
- Factor is whole-number on purpose: every low-res cell covers the same number of screen pixels.

## Screen pass

`screen.frag.glsl` (reference: `src/psx/ditherQuantise.ts`).

```
p     = gl_FragCoord.xy / uFactor            // position in low-res cell units
cell  = ivec2(floor(p))
src   = nearest ? texelFetch(tLow, clamp(cell, 0, size-1))
               : manual bilinear of the 4 texels around (p - 0.5)
t     = dither ? BAYER[(cell.y & 3) * 4 + (cell.x & 3)] / 16 - 0.5 + 1/32 : 0
steps = uLevels - 1
out   = floor(clamp(src.rgb, 0, 1) * steps + 0.5 + t) / steps      // per channel
```

- `BAYER = [0,8,2,10, 12,4,14,6, 3,11,1,9, 15,7,13,5]` (4x4, row-major). Threshold range ±0.46875, mean 0.
- `uLevels = levelsFor(colorReduce, colorLevels)` = `colorReduce ? max(colorLevels, 2) : 256`. 32 levels = 15-bit colour (5 bits per channel).
- Dither is indexed by low-res cell, not screen pixel, so the pattern scales with the pixelation.
- Bilinear is manual (`texelFetch` x4) so the target stays exactly Nearest/no-mip; it is used only when `nearest` is off.
- Alpha is passed through from the target.

## PS1 material

`Ps1Material` = `RawShaderMaterial`, `glslVersion: GLSL3`, `FrontSide`, depth test and write on. Shaders: `ps1.vert.glsl`, `ps1.frag.glsl`. Reference maths: `src/render/ps1Math.ts` (the e2e pixel tests predict pixels with it).

### Uniforms

| Uniform | Meaning | Set by |
|---|---|---|
| `tAtlas`, `uAtlasSize` | atlas texture and its side in texels | `setAtlas` |
| `uSnapSize` | snap grid in cells (`snapGridSize`) | `sync` |
| `uSnap` | 1 = snap on | `sync` (`vertexSnap`) |
| `uAffine` | 0 perspective-correct .. 1 affine | `sync` (`affine`) |
| `uLighting` | 1 lit, 0 unlit | `setLighting` |
| `uFlat` | 1 = flat shading | `setFlat` |
| `uLightDir`, `uAmbient`, `uFullLit` | headlight constants (below) | defaults from `DEFAULT_LIGHT` |

### Vertex snap

```
clip = projection * modelView * position
if (uSnap > 0.5 && clip.w > 1e-4) {            // SNAP_MIN_W
  grid    = uSnapSize * 0.5                    // steps per NDC unit
  clip.xy = floor(clip.xy / clip.w * grid + 0.5) / grid * clip.w
}
```

- TS reference: `snapNdc(ndc, size) = floor(ndc * size/2 + 0.5) / (size/2)`.
- `floor(x + 0.5)` instead of GLSL `round()`: exact halves are implementation-defined in GLSL, the reference rounds them up.
- Vertices at or behind `w <= 1e-4` are not snapped.
- Snap happens in clip space before rasterisation; the depth of the vertex (`w`) is untouched.

### Snap grid `snapRows`

```
snapGridSize(lowW, lowH, snapRows) = { width: max(1, ceil(lowW * snapRows / lowH)), height: max(1, snapRows) }
```

- Independent of the render size: `snapRows` rows, columns follow the low-res aspect.
- Range `SNAP_ROWS_MIN = 30` .. `SNAP_ROWS_MAX = 240` (URL value clamped to it; panel slider "snap grid").
- `snapRows` equal to the low-res height = snap to render pixels. A coarser grid (default 120 vs 240 rows) makes the wobble visible; at one render pixel it hides inside the pixelation.
- Model view: the grid scales with the view so a cell is the same number of low-res pixels as in the full view: `scaledSnapRows = max(1, round(snapRows * viewH / lowH))`, columns from the view's aspect (`ModelView.sync`). In the inset a smaller view gets proportionally fewer rows.

### Affine UV trick

```glsl
// vertex
vUv  = uv;
vAff = vec3(uv * clip.w, clip.w);       // clip.w after snap
// fragment
vec2 uvAffine = vAff.xy / vAff.z;
vec2 uv = mix(vUv, uvAffine, uAffine);
```

- The GPU interpolates varyings perspective-correctly, so `(uv*w, w)` interpolated and divided gives `sum(b_i * uv_i)` with screen-space barycentrics `b_i`: linear in screen space = PS1 texture warp.
- `uAffine` blends: 0 = normal, 1 = full PS1, in between = partial (the A key toggles 0/1; URL and slider accept any 0..1).
- UVs are clamped half a texel inside `[0,1]` (`0.5 / uAtlasSize`) so lookups never reach across the border.

### Nearest sampling

`texelFetch(tAtlas, clamp(ivec2(floor(uv * size)), 0, size-1), 0)`: exact texel, no filtering, independent of the texture's filter flags. No mips.

### Flat shading via derivatives

```glsl
vec3 faceCross = cross(dFdx(vViewPos), dFdy(vViewPos));
vec3 faceN = length(faceCross) > 1e-20 ? normalize(faceCross) : vec3(0, 0, 1);
float light = (uFlat > 0.5 && uLighting > 0.5) ? flatLight(faceN) : vLight;
```

- One normal per triangle from screen-space derivatives of the interpolated view position: no extra geometry, no per-face attributes. It faces the camera regardless of winding.
- Derivatives are taken outside any branch.
- Off: Gouraud, i.e. the per-vertex light `vLight` interpolated.

### Headlight lighting

```
light = mix(ambient, 1, min(max(dot(n, l), 0) / (l.z * fullLit), 1))     // l = uLightDir, view space
colour = clamp(texel.rgb * light, 0, 1)                                    // uLighting = 0 → light = 1
```

| Constant (`DEFAULT_LIGHT`) | Value | Meaning |
|---|---|---|
| `toLight` (`uLightDir`) | `(0, 0, 1)` | headlight: straight down the view axis |
| `ambient` (`uAmbient`) | `0.9` | brightness floor (grazing surfaces) |
| `fullLit` (`uFullLit`) | `0.5` | plateau: a surface with at least half a frontal surface's `n . l` (up to 60 degrees off the view axis) is fully lit |

- A camera-facing surface is exactly 1, so the lit face is never darker than the camera picture it covers. The baked atlas already holds the real shadows; a light from above would darken them twice.
- Light is a multiplier on display-space bytes. No gamma, no linear round trip.
- Normals for Gouraud: `normalize(normalMatrix * normal)`; `FaceMesh` builds area-weighted vertex normals from its screen-counter-clockwise triangles.

## Colour-space policy

The whole chain works in display (sRGB-encoded) values and never converts.

| Where | Setting |
|---|---|
| Source textures (video, canvas) | `NoColorSpace`: no linearisation on sampling |
| Low-res target, atlas target, atlas/placeholder `DataTexture`s | RGBA8, `NoColorSpace`, hold display bytes as is |
| Background, screen, atlas-bake, PS1 materials | `RawShaderMaterial`: bypass three's colour-space and tone-mapping chunks |
| `renderer.outputColorSpace` | `LinearSRGBColorSpace` ("write untouched") |
| `renderer.toneMapping` | `NoToneMapping` |
| Clear colours | `Color.setRGB(r, g, b, LinearSRGBColorSpace)` from display bytes, so they are written as is |

Why:
- The quantiser must see display values, exactly like the reference (psx-filter Godot add-on).
- Linear values in 8 bits would band badly.
- `SRGBColorSpace` on a source would select an `SRGB8_ALPHA8` texture and decode to linear on sampling.
- Built-in three materials (`MeshBasicMaterial` etc.) are wrong here: a hex colour is converted to linear on assignment and, into a render target, never re-encoded, so it comes out dark. Use `Ps1Material` or a `RawShaderMaterial`.

Fixed colours (display bytes): pipeline clear `(16, 16, 24)`, inset frame `(224, 224, 236)`, model background `(24, 24, 32)`, atlas clear `(128, 115, 107)` (posterised like the rest).

## Look parts and toggles

Each artefact is an independent part of `PsxParts` (`src/psx/parts.ts`), switchable in the panel, by key, or by URL. Keys are ignored with Ctrl/Meta/Alt, on key repeat, and while typing in an input.

| Key | Part (`PsxParts`) | URL param | Panel range | Effect |
|---|---|---|---|---|
| `P` | `pixelate` | `pixelate=1\|0` | | Render into the low-res target; off = factor 1 |
| | `rows` | `rows=N` | 60..720 | Target rows; factor = `round(screenH / rows)` |
| `N` | `nearest` | `nearest=1\|0` | | Nearest cell fetch; off = bilinear |
| `D` | `dither` | `dither=1\|0` | | Bayer 4x4 per low-res cell |
| `C` | `colorReduce` | `colorReduce=1\|0` | | Quantise to `colorLevels`; off = 256 |
| | `colorLevels` | `levels=N` | 2..256 | Levels per channel (32 = 15-bit) |
| `V` | `vertexSnap` | `vertexSnap=1\|0` | | Snap vertices to the snap grid |
| | `snapRows` | `snapRows=N` (30..240) | 30..240 | Snap grid height in rows |
| `A` | `affine` | `affine=0..1` | 0..1 | Affine texture mapping amount; key flips 0 ↔ 1 |
| `M` | | `view=model` | | Swap camera and model views (needs inset) |
| `T` | | `perf=1` | | Perf overlay ([PERFORMANCE.md](PERFORMANCE.md)) |

- Boolean URL values: `1`/`true`/`on`, `0`/`false`/`off`, case-insensitive; anything else is ignored.
- URL part params override the preset's value; the preset dropdown keeps showing the last preset picked.
- `?affine` outside 0..1 is clamped; non-numeric ignored. `?levels` and `?rows` need positive integers (`levels` below 2 is raised to 2 at use).

### Presets

`?preset=authentic|custom` (case-insensitive; `authentic-ps1` / `custom-ps1` also work; anything else ignored; default `custom-ps1`). A preset sets every value it covers: all parts and six face options. Picking one in the panel dropdown applies both (the face folder follows).

| Value | `authentic-ps1` | `custom-ps1` (default) |
|---|---|---|
| `pixelate` | true | true |
| `rows` | 240 | 240 |
| `nearest` | true | true |
| `dither` | true | true |
| `colorReduce` | true | true |
| `colorLevels` | 32 | 32 |
| `vertexSnap` | true | true |
| `snapRows` | **240** | **120** |
| `affine` | 1 | 1 |
| face `detail` | `low` | `low` |
| face `lighting` | true | true |
| face `flatShading` | true | true |
| face `posterise` | true | true |
| face `posteriseLevels` | 16 | 16 |
| face `atlasSize` | **128** | **256** |

- Differ only in `snapRows` and `atlasSize`.
- `authentic-ps1`: PS1's own numbers. One-pixel snap on 240 rows (GTE whole-pixel vertex coordinates at 320x240), 128-texel atlas.
- `custom-ps1`: tuned. Coarser 120-row snap so the jitter is visible, sharper 256 atlas.
- Not covered by presets (keep their value): `showMesh` true, `depthScale` 1.5, `smoothing` true, `trackingHz` 30.
- `custom-ps1` parts equal `DEFAULT_PARTS`.

## Views and inset

The model view (`ModelView`) is a second scene drawn into the same low-res target, so it is snapped, dithered and quantised like everything else. It is shown full size or in an inset; the camera picture takes the other slot.

### Layout math (`computeInset`, `ViewLayout.ts`)

```
short  = min(low.w, low.h)
side   = min(short, max(3, round(0.35 * short)))         // INSET_FRACTION = 0.35, min 2*INSET_BORDER+1
rect.x = max(0, low.w - 2 - side)                         // INSET_MARGIN = 2
rect.y = max(0, low.h - 2 - side)                         // top right (origin bottom-left)
content = rect inset by INSET_BORDER = 1 on every side   // inner = max(1, side - 2)
css.x  = rect.x * cell.w
css.y  = cssH - (rect.y + rect.h) * cell.h                // css origin top-left
```

- Square inset in the top-right corner, 2 low-res pixels from the edges, with a 1-pixel light frame.
- `cell` = CSS pixels per low-res cell = `cssSize * factor / drawingBufferSize` per axis (accounts for the target overhang).
- Example: 320x240 viewport, `rows=60` → factor 4, target 80x60, side 21, rect at `(57, 37)` from the bottom-left.
- Two coordinate systems: low-res pixels (origin **bottom-left**, GL) and CSS pixels (origin **top-left**, pointer events).
- `hitTest(x, y)`: left/top edges inclusive, right/bottom exclusive.

### Viewport, scissor, fit (`planView`)

| Fit | Viewport | Scissor | Camera aspect | Used for |
|---|---|---|---|---|
| `rect` (default) | the rect | the rect | rect `w / h` | model view |
| `cover` | whole target scaled by `k = max(rect.w/low.w, rect.h/low.h)`, `ceil`'d, centred on the rect | the rect | whole-target aspect | camera picture in the inset |
| rect `'full'` | whole target | none | target aspect | main view |

- `cover` keeps the video and the face mesh aligned: both are placed for the full target, then centre-cropped by the scissor.
- Per view in order: set viewport, scissor (test on only for rects), camera aspect (non-cover perspective cameras), clear (`view.clear` colour region, else depth only), render if `visible()`. Later views land on top. Afterwards the renderer's own viewport/scissor are restored.

### Views drawn per state

| Inset | `view` | Views, in draw order |
|---|---|---|
| off | `camera` | camera full: background (clears `(16,16,24)`), `scene3d` (face mesh) |
| on | `camera` | camera full, frame (inset rect cleared `(224,224,236)`), model in `content` |
| on | `model` | model full (clears `(24,24,32)`), frame, camera in `content` with `cover` |

`scene3d` is skipped while it has no children; the background while there is no source frame.

### Swap and state

- Swap: tap in the inset (primary pointer; down-to-up movement at most `TAP_SLOP_PX = 10` CSS px; `hitTest` on the inset), key `M`, or `window.__ps1.setView('model')`.
- `viewState = { view, inset }` in `main.ts`. Inset off forces `view = 'camera'`. `setView('model')` switches the inset on.
- `model.update` runs only while the inset is on; aspect = target aspect when `view = 'model'`, else 1.
- Model view: orbit 20 deg/s around Y, FOV 30, 10 degrees elevation, distance `r * 1.15 / sin(h)` from the bounding radius `r` (`h` = the narrower of the vertical and horizontal half-FOV), background `(24, 24, 32)`. Until the live head exists (or when the source is not tracked) a flat-shaded icosahedron (20 faces, 5x5 atlas, four orange tones) stands in.

### URL parameters

| Param | Values | Default | Effect |
|---|---|---|---|
| `source` | `camera`, `pattern`, `replay` | `camera` | Frame source |
| `replay` | same-origin / relative URL | `replay/face.webm` or `.mp4` | Clip override for `source=replay` (other origins are ignored) |
| `pattern` | `animated`, `flat`, `ramp` | `animated` | Test pattern (only `source=pattern`) |
| `grey` | 0..255 | 128 | Grey of `pattern=flat` |
| `mirror` | `1` | off | Mirror the pattern source (test hook; read in `main.ts`) |
| `preset` | `authentic`, `custom` | `custom` | Look preset |
| `pixelate`, `nearest`, `dither`, `colorReduce`, `vertexSnap` | boolean | preset | Look parts |
| `affine` | 0..1 | preset (1) | Affine amount |
| `rows` | int > 0 | 240 | Target rows |
| `levels` | int > 0 | 32 | Colour levels |
| `snapRows` | int, clamped 30..240 | preset | Snap grid rows |
| `inset` | boolean | on; off for `source=pattern` (unless `view=model`) and for `test=` pages | Model inset |
| `view` | `camera`, `model` | `camera` | Main view; `model` implies the inset unless `inset=0` |
| `delegate` | `cpu` | auto | Tracking on CPU only ([TRACKING.md](TRACKING.md)) |
| `test` | `ps1mesh` | none | Mesh pixel-test page, no face rig ([TESTING.md](TESTING.md)) |
| `perf`, `benchSeconds` | see [PERFORMANCE.md](PERFORMANCE.md) | | Overlay and benchmark length |

## See also

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [TRACKING.md](TRACKING.md)
- [PERFORMANCE.md](PERFORMANCE.md)
- [TESTING.md](TESTING.md)
