// Pass 2: low-res target -> canvas. Bayer 4x4 ordered dither + per-channel quantise, indexed by
// LOW-RES CELL. Must stay equivalent to src/psx/ditherQuantise.ts (the unit-tested reference).
// Cell (0,0) is the bottom-left cell (GL convention); cell = floor(gl_FragCoord / uFactor).
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D tLow;
uniform ivec2 uLowSize; // low-res target size in texels
uniform float uFactor;  // screen pixels per low-res pixel (1 when pixelate is off)
uniform float uNearest; // 1.0 = nearest (cell centre), 0.0 = bilinear upscale
uniform float uDither;  // 1.0 = Bayer dither on
uniform float uLevels;  // levels per channel, >= 2 (256 when colour reduce is off)

layout(location = 0) out highp vec4 outColor;

const int BAYER[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);

vec4 fetchTexel(ivec2 c) {
  return texelFetch(tLow, clamp(c, ivec2(0), uLowSize - ivec2(1)), 0);
}

void main() {
  vec2 p = gl_FragCoord.xy / uFactor; // position in low-res cell units
  ivec2 cell = ivec2(floor(p));

  vec4 src;
  if (uNearest > 0.5) {
    src = fetchTexel(cell); // exact low-res texel at the cell centre
  } else {
    // Manual bilinear (texelFetch keeps the target NEAREST/no-mip and exact).
    vec2 q = p - 0.5;
    ivec2 i = ivec2(floor(q));
    vec2 f = fract(q);
    src = mix(mix(fetchTexel(i), fetchTexel(i + ivec2(1, 0)), f.x),
              mix(fetchTexel(i + ivec2(0, 1)), fetchTexel(i + ivec2(1, 1)), f.x), f.y);
  }

  ivec2 b = ivec2(cell.x & 3, cell.y & 3);
  float t = uDither > 0.5 ? float(BAYER[b.y * 4 + b.x]) / 16.0 - 0.5 + 1.0 / 32.0 : 0.0;
  float steps = uLevels - 1.0;
  vec3 c = floor(clamp(src.rgb, 0.0, 1.0) * steps + 0.5 + t) / steps;
  outColor = vec4(c, src.a);
}
