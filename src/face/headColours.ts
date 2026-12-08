import { CANONICAL_FACE } from './canonicalFace';
import { planarUv } from './planarUv';

/** An 8-bit display-space colour. */
export type Rgb = readonly [number, number, number];

/** Hair: a fixed dark brown until the hair colour is sampled from the camera picture. */
export const DEFAULT_HAIR_RGB: Rgb = [60, 40, 30];

/** Used for the skin when the atlas has no baked texels to sample. */
export const DEFAULT_SKIN_RGB: Rgb = [200, 150, 125];

/**
 * Landmarks whose atlas texels are sampled for the skin: the cheekbones and the cheeks (below the eyes, beside the nose and
 * mouth, clear of the lips, nostrils, brows and eyelids) and the forehead above the brows. Landmark names follow MediaPipe's
 * face mesh; the atlas position of each is its planar UV (src/face/planarUv.ts).
 */
export const SKIN_SAMPLE_LANDMARKS: readonly number[] = [50, 280, 117, 346, 187, 411, 151, 108, 337];

/** Half-size of the sampled square around each landmark, as a share of the atlas size (at least 1 texel). */
const WINDOW = 0.02;

export interface SamplePoint {
  /** Texel column and row (row 0 = bottom row, v = 0, like FaceAtlas.read). */
  x: number;
  y: number;
  /** The sampled window is the square x - half .. x + half, y - half .. y + half. */
  half: number;
}

/** Where the skin is sampled in an atlas of `size` x `size` texels. */
export function skinSamplePoints(size: number): SamplePoint[] {
  const half = Math.max(1, Math.round(size * WINDOW));
  return SKIN_SAMPLE_LANDMARKS.map((l) => {
    const [u, v] = planarUv(CANONICAL_FACE.positions[l * 3]!, CANONICAL_FACE.positions[l * 3 + 1]!);
    return { x: Math.min(size - 1, Math.floor(u * size)), y: Math.min(size - 1, Math.floor(v * size)), half };
  });
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const n = values.length;
  return n % 2 ? values[(n - 1) / 2]! : (values[n / 2 - 1]! + values[n / 2]!) / 2;
}

/**
 * Skin colour of the face: the per-channel median of the atlas texels around the cheek and forehead landmarks. `rgba` is an
 * atlas read-back (size x size x 4 bytes, row 0 = bottom, see FaceAtlas.read). The median shrugs off shadows, highlights,
 * glasses and stray texels; texels with alpha 0 (never baked) are skipped. Falls back to DEFAULT_SKIN_RGB if none is left.
 */
export function skinColourFromAtlas(rgba: ArrayLike<number>, size: number): Rgb {
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  for (const p of skinSamplePoints(size)) {
    for (let y = Math.max(0, p.y - p.half); y <= Math.min(size - 1, p.y + p.half); y++) {
      for (let x = Math.max(0, p.x - p.half); x <= Math.min(size - 1, p.x + p.half); x++) {
        const i = (y * size + x) * 4;
        if (i + 3 >= rgba.length || rgba[i + 3] === 0) continue;
        r.push(rgba[i]!);
        g.push(rgba[i + 1]!);
        b.push(rgba[i + 2]!);
      }
    }
  }
  if (r.length === 0) return DEFAULT_SKIN_RGB;
  return [Math.round(median(r)), Math.round(median(g)), Math.round(median(b))];
}

/** Hair colour; a fixed default for now (a camera-sampled one can replace this later). */
export function hairColour(): Rgb {
  return DEFAULT_HAIR_RGB;
}

/** The neck is the skin colour a little darker (it is in the shadow of the jaw). */
export function neckColour(skin: Rgb, shade = 0.85): Rgb {
  const f = (v: number): number => Math.max(0, Math.min(255, Math.round(v * shade)));
  return [f(skin[0]), f(skin[1]), f(skin[2])];
}
