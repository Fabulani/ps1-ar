// Face atlas bake: each decimated-mesh triangle is drawn over its canonical-UV footprint (the clip position IS the
// UV, gl_Position.xy = uv * 2 - 1, supplied as `position`) and samples the camera frame at the vertex' video position.
precision highp float;

in vec3 position;    // xy = uv * 2 - 1 (see src/face/atlasMath.ts), z = 0
in vec2 aVideoUv;    // texture coordinate of the landmark in the unmirrored video texture

out vec2 vVideoUv;

void main() {
  vVideoUv = aVideoUv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
