// PS1 surface material, vertex stage (GLSL ES 3.00; RawShaderMaterial + glslVersion GLSL3).
// Must stay equivalent to src/render/ps1Math.ts (the unit-tested reference).
//  - vertex snap: clip.xy / w is rounded to the snap grid (uSnapSize * 0.5 steps per NDC unit; the grid has its own,
//    usually coarser, resolution: snapRows rows at the low-res aspect), then scaled back by w
//  - affine UV: vAff = vec3(uv * w, w); the fragment stage divides it out, which undoes the GPU's perspective correction
//  - Gouraud light: one directional light, normalised so a surface facing the camera is exactly 1 and turned-away
//    surfaces fall to the floor uAmbient (a headlight: uLightDir is the view axis), evaluated per vertex (view space), applied later as a multiplier
//  - flat shading: the view-space position is passed on; the fragment stage takes the triangle's own normal from its
//    screen-space derivatives (one normal per face, no extra geometry) and lights that instead of the Gouraud term
// All colour work is in display space; nothing here converts colour spaces (see Ps1Pipeline.ts).
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;

uniform vec2 uSnapSize;  // snap grid size in cells (not the render size)
uniform float uSnap;     // 1.0 = snap vertices to the snap grid
uniform float uLighting; // 1.0 = Gouraud lighting, 0.0 = unlit
uniform vec3 uLightDir;  // unit vector towards the light, view space
uniform float uAmbient;  // brightness floor of surfaces turned away from the light
uniform float uFullLit;  // plateau: surfaces at or above this share of a frontal surface's Lambert term are fully lit

out vec2 vUv;
out vec3 vAff;
out float vLight;
out vec3 vViewPos;

void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vViewPos = view.xyz;
  vec4 clip = projectionMatrix * view;
  if (uSnap > 0.5 && clip.w > 1e-4) {
    vec2 grid = uSnapSize * 0.5;
    // floor(x + 0.5) rather than round(): GLSL leaves the rounding of exact halves open, the reference rounds them up.
    clip.xy = floor(clip.xy / clip.w * grid + 0.5) / grid * clip.w;
  }
  gl_Position = clip;

  vUv = uv;
  vAff = vec3(uv * clip.w, clip.w);

  vec3 n = normalize(normalMatrix * normal);
  // dot(n, l) / l.z is what a surface facing the camera (n = +z) gets, so that one is exactly 1 (as is the whole plateau).
  float light = mix(uAmbient, 1.0, min(max(dot(n, uLightDir), 0.0) / (uLightDir.z * uFullLit), 1.0));
  vLight = mix(1.0, light, uLighting);
}
