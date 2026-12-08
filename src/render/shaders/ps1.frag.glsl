// PS1 surface material, fragment stage. Nearest sampling of the face atlas, affine or perspective UVs, display-space
// colour straight to the low-res target (no tone mapping, no colour-space conversion).
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D tAtlas;
uniform float uAtlasSize; // atlas width = height in texels
uniform float uAffine;    // 0 = perspective-correct, 1 = fully affine (PS1)

in vec2 vUv;
in vec3 vAff;
in float vLight;

layout(location = 0) out highp vec4 outColor;

void main() {
  // The GPU interpolates (uv * w, w) perspective-correctly, so their ratio is the screen-linear (affine) UV.
  vec2 uvAffine = vAff.xy / vAff.z;
  vec2 uv = mix(vUv, uvAffine, uAffine);
  float half_texel = 0.5 / uAtlasSize;
  uv = clamp(uv, vec2(half_texel), vec2(1.0 - half_texel));
  ivec2 texel = clamp(ivec2(floor(uv * uAtlasSize)), ivec2(0), ivec2(int(uAtlasSize) - 1));
  vec3 colour = texelFetch(tAtlas, texel, 0).rgb * vLight; // display-space bytes times the Gouraud multiplier
  outColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
}
