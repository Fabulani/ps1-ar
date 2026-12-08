// The camera texture has colorSpace = NoColorSpace: raw display-space bytes in, display-space bytes out (no conversion).
precision highp float;
precision highp sampler2D;

uniform sampler2D tSource;

in vec2 vVideoUv;

layout(location = 0) out highp vec4 outColor;

void main() {
  outColor = vec4(texture(tSource, vVideoUv).rgb, 1.0);
}
