// PS1 surface material, vertex stage (GLSL ES 3.00; RawShaderMaterial + glslVersion GLSL3).
// Must stay equivalent to src/render/ps1Math.ts (the unit-tested reference).
//  - vertex snap: clip.xy / w is rounded to the low-res pixel grid (size * 0.5 steps per NDC unit), then scaled back by w
//  - affine UV: vAff = vec3(uv * w, w); the fragment stage divides it out, which undoes the GPU's perspective correction
//  - Gouraud light: one directional light + ambient evaluated per vertex (view space), applied later as a multiplier
// All colour work is in display space; nothing here converts colour spaces (see Ps1Pipeline.ts).
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 uv;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;

uniform vec2 uLowSize;   // low-res target size in pixels
uniform float uSnap;     // 1.0 = snap vertices to the low-res pixel grid
uniform float uLighting; // 1.0 = Gouraud lighting, 0.0 = unlit
uniform vec3 uLightDir;  // unit vector towards the light, view space
uniform float uAmbient;
uniform float uDiffuse;

out vec2 vUv;
out vec3 vAff;
out float vLight;

void main() {
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  if (uSnap > 0.5 && clip.w > 1e-4) {
    vec2 grid = uLowSize * 0.5;
    // floor(x + 0.5) rather than round(): GLSL leaves the rounding of exact halves open, the reference rounds them up.
    clip.xy = floor(clip.xy / clip.w * grid + 0.5) / grid * clip.w;
  }
  gl_Position = clip;

  vUv = uv;
  vAff = vec3(uv * clip.w, clip.w);

  vec3 n = normalize(normalMatrix * normal);
  float light = uAmbient + uDiffuse * max(dot(n, uLightDir), 0.0);
  vLight = mix(1.0, light, uLighting);
}
