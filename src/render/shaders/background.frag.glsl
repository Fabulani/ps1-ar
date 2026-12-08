// Pass 1: copy the (cover-fitted, optionally mirrored) source frame into the low-res target.
// The source texture has colorSpace = NoColorSpace, so the raw display-space (sRGB-encoded)
// bytes are passed through untouched; see Ps1Pipeline.ts for the colour space rationale.
precision highp float;
precision highp sampler2D;

uniform sampler2D tSource;

in vec2 vUv;

layout(location = 0) out highp vec4 outColor;

void main() {
  outColor = vec4(texture(tSource, vUv).rgb, 1.0);
}
