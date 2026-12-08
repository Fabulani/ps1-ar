import { PS1_FACE } from './ps1Face';

/** Clip-space position of a canonical UV when the atlas is baked: gl_Position.xy = uv * 2 - 1. */
export function uvToClip(u: number, v: number): [number, number] {
  return [u * 2 - 1, v * 2 - 1];
}

/**
 * Texture coordinates (v up, of the UNMIRRORED video texture, three's default flipY) of each chosen vertex, from
 * the landmarks' x, y (y down). Fills `out` (2 floats per vertex).
 */
export function videoTexCoords(landmarks: ArrayLike<number>, out: Float32Array): void {
  const { landmarkIndices, vertexCount } = PS1_FACE;
  for (let i = 0; i < vertexCount; i++) {
    const l = landmarkIndices[i]!;
    out[i * 2] = landmarks[l * 3]!;
    out[i * 2 + 1] = 1 - landmarks[l * 3 + 1]!;
  }
}

/**
 * The bake draws each triangle over its UV footprint; a nearest lookup right at the mesh border can land on a texel whose
 * centre lies just outside the footprint and was never written. Growing the mesh slightly (and the video coordinates
 * with it, about their own centre, which keeps a locally affine UV-to-video mapping intact) fills those texels.
 */
export const ATLAS_OVERSCAN = 1.04;

export interface AtlasBakeVertices {
  /** Clip-space xy per vertex (2 floats). */
  clip: Float32Array;
  /** Video texture coordinates per vertex (2 floats), grown consistently with `clip`. */
  video: Float32Array;
}

/**
 * Vertex data of the atlas bake: clip = (centre + (uv - centre) * k) * 2 - 1 and video = vcentre + (video - vcentre) * k,
 * where the centres are the vertex centroids. `out` can be passed to avoid allocating.
 */
export function atlasBakeVertices(
  uvs: ArrayLike<number>,
  video: ArrayLike<number>,
  overscan: number,
  out: AtlasBakeVertices = {
    clip: new Float32Array(uvs.length),
    video: new Float32Array(uvs.length),
  },
): AtlasBakeVertices {
  const n = uvs.length / 2;
  let cu = 0;
  let cv = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    cu += uvs[i * 2]!;
    cv += uvs[i * 2 + 1]!;
    vx += video[i * 2]!;
    vy += video[i * 2 + 1]!;
  }
  cu /= n;
  cv /= n;
  vx /= n;
  vy /= n;
  for (let i = 0; i < n; i++) {
    const u = cu + (uvs[i * 2]! - cu) * overscan;
    const v = cv + (uvs[i * 2 + 1]! - cv) * overscan;
    const c = uvToClip(u, v);
    out.clip[i * 2] = c[0];
    out.clip[i * 2 + 1] = c[1];
    out.video[i * 2] = vx + (video[i * 2]! - vx) * overscan;
    out.video[i * 2 + 1] = vy + (video[i * 2 + 1]! - vy) * overscan;
  }
  return out;
}
