/**
 * Landmark index groups of the MediaPipe face mesh (468 points), used by scripts/gen-ps1-face.mjs to pick the
 * decimated PS1 topology and by the tests. The grouping follows MediaPipe's face-mesh connection sets
 * (FACEMESH_FACE_OVAL, _LIPS, _LEFT_EYE, ...; Apache-2.0, Copyright The MediaPipe Authors); "left" and "right" are
 * the subject's own sides, as in MediaPipe. Loops are ordered along the contour.
 */

/** The 36-point face outline (a closed loop, forehead centre first). */
export const FACE_OVAL: readonly number[] = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

export const LIPS_OUTER: readonly number[] = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
export const LIPS_INNER: readonly number[] = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];

export const RIGHT_EYE: readonly number[] = [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7];
export const LEFT_EYE: readonly number[] = [362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382];

export const RIGHT_EYEBROW: readonly number[] = [46, 53, 52, 65, 55, 107, 66, 105, 63, 70];
export const LEFT_EYEBROW: readonly number[] = [276, 283, 282, 295, 285, 336, 296, 334, 293, 300];

/** Bridge from between the brows down to the tip, then the underside, the nostrils and the nose wings. */
export const NOSE: readonly number[] = [168, 6, 197, 195, 5, 4, 1, 19, 94, 2, 98, 97, 326, 327, 129, 358, 49, 279, 64, 294];

/** Landmarks the decimation must always keep (outline aside): eye and brow ends, nose, mouth corners and centres, chin. */
export const KEY_LANDMARKS: readonly number[] = [33, 133, 362, 263, 46, 276, 168, 4, 61, 291, 0, 17, 13, 14, 152, 10];
