// PS1 surface material, fragment stage. Nearest sampling of the face atlas, affine or perspective UVs, display-space
// colour straight to the low-res target (no tone mapping, no colour-space conversion).
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D tAtlas;
uniform float uAtlasSize; // atlas width = height in texels
uniform float uAffine;    // 0 = perspective-correct, 1 = fully affine (PS1)
uniform float uLighting;  // 1.0 = lit, 0.0 = unlit
uniform float uFlat;      // 1.0 = flat shading: light from the triangle's own normal instead of the Gouraud vertex light
uniform vec3 uLightDir;   // unit vector towards the light, view space
uniform float uAmbient;   // brightness floor of surfaces turned away from the light
uniform float uFullLit;   // plateau of fully lit surfaces (see the vertex stage)

in vec2 vUv;
in vec3 vAff;
in float vLight;
in vec3 vViewPos;

layout(location = 0) out highp vec4 outColor;

void main() {
  // Flat light: the face normal is the cross product of the screen-space derivatives of the (linearly interpolated) view
  // position; it faces the camera whatever the winding. Derivatives are taken outside any branch.
  vec3 faceCross = cross(dFdx(vViewPos), dFdy(vViewPos));
  float crossLen = length(faceCross);
  vec3 faceN = crossLen > 1e-20 ? faceCross / crossLen : vec3(0.0, 0.0, 1.0);
  float flatLight = mix(uAmbient, 1.0, min(max(dot(faceN, uLightDir), 0.0) / (uLightDir.z * uFullLit), 1.0));
  float light = (uFlat > 0.5 && uLighting > 0.5) ? flatLight : vLight;

  // The GPU interpolates (uv * w, w) perspective-correctly, so their ratio is the screen-linear (affine) UV.
  vec2 uvAffine = vAff.xy / vAff.z;
  vec2 uv = mix(vUv, uvAffine, uAffine);
  float half_texel = 0.5 / uAtlasSize;
  uv = clamp(uv, vec2(half_texel), vec2(1.0 - half_texel));
  ivec2 texel = clamp(ivec2(floor(uv * uAtlasSize)), ivec2(0), ivec2(int(uAtlasSize) - 1));
  vec3 colour = texelFetch(tAtlas, texel, 0).rgb * light; // display-space bytes times the light multiplier
  outColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
}
