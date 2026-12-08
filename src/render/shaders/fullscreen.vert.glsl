// GLSL ES 3.00 (RawShaderMaterial + glslVersion GLSL3: three prepends `#version 300 es`).
// Full-screen triangle (-1,-1) (3,-1) (-1,3). Pass 1 uses the cover-fit / mirror uniforms to
// compute the video UV; the screen pass leaves them at identity and ignores vUv.
precision highp float;

in vec3 position;

uniform vec2 uUvScale; // cover-fit scale about the image centre, components in (0,1]
uniform float uMirror; // 1.0 = flip horizontally (selfie view)

out vec2 vUv;

void main() {
  vec2 uv = position.xy * 0.5 + 0.5;
  uv = (uv - 0.5) * uUvScale + 0.5;
  uv.x = mix(uv.x, 1.0 - uv.x, uMirror);
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
