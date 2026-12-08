import { CANONICAL_FACE } from './canonicalFace.ts'; // explicit extension: scripts/gen-ps1-face.mjs imports this file straight from Node
import { FACE_OVAL } from './landmarkGroups.ts';

/**
 * Planar front unwrap of the PS1 face: the atlas UV of a vertex is its canonical frontal position (x right, y up, in cm)
 * scaled uniformly (aspect preserved) so that the face oval fits [0, 1] with a small margin, centred on both axes.
 * The canonical MediaPipe UVs are a polar unwrap that gives the eyes, nose and mouth very few texels; a front projection
 * is what the camera sees, so those features get their real share of the atlas. Origin bottom-left, like the video
 * texture, so the atlas is the upright picture.
 *
 * Shared by scripts/gen-ps1-face.mjs (which writes the UVs into src/face/ps1Face.ts) and the tests.
 */

/** Empty border around the oval in UV units; room for the bake's overscan (see ATLAS_OVERSCAN) and for nearest sampling. */
export const PLANAR_UV_MARGIN = 0.03;

interface Mapping {
  x0: number;
  y0: number;
  scale: number;
  offU: number;
  offV: number;
}

const mapping: Mapping = (() => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const l of FACE_OVAL) {
    const x = CANONICAL_FACE.positions[l * 3]!;
    const y = CANONICAL_FACE.positions[l * 3 + 1]!;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const span = 1 - 2 * PLANAR_UV_MARGIN;
  const scale = span / Math.max(maxX - minX, maxY - minY);
  return {
    x0: minX,
    y0: minY,
    scale,
    offU: (1 - (maxX - minX) * scale) / 2,
    offV: (1 - (maxY - minY) * scale) / 2,
  };
})();

/** UV of a canonical frontal position (cm). */
export function planarUv(x: number, y: number): [number, number] {
  return [(x - mapping.x0) * mapping.scale + mapping.offU, (y - mapping.y0) * mapping.scale + mapping.offV];
}

/** The UV rectangle the face oval covers. */
export function planarUvBounds(): { minU: number; maxU: number; minV: number; maxV: number } {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const l of FACE_OVAL) {
    const [u, v] = planarUv(CANONICAL_FACE.positions[l * 3]!, CANONICAL_FACE.positions[l * 3 + 1]!);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}
