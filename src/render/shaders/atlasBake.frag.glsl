// The camera texture has colorSpace = NoColorSpace: raw display-space bytes in, display-space bytes out (no conversion).
// Optional posterise: every channel is quantised to uLevels levels, round(c * (n - 1)) / (n - 1), the same grid the
// screen pass uses (see src/psx/ditherQuantise.ts; reference posteriseByte in src/face/atlasMath.ts).
precision highp float;
precision highp sampler2D;

uniform sampler2D tSource;
uniform float uLevels; // levels per channel, >= 2; 256 = no posterise

in vec2 vVideoUv;

layout(location = 0) out highp vec4 outColor;

void main() {
  vec3 c = clamp(texture(tSource, vVideoUv).rgb, 0.0, 1.0);
  if (uLevels < 255.5) {
    float steps = uLevels - 1.0;
    c = floor(c * steps + 0.5) / steps;
  }
  outColor = vec4(c, 1.0);
}
