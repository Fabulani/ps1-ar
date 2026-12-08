/**
 * UV scale (about the centre) that makes a source of aspect `srcAspect` cover a destination of
 * aspect `dstAspect` without distortion (CSS `object-fit: cover`). Components are in (0, 1].
 */
export function coverFit(srcAspect: number, dstAspect: number): { x: number; y: number } {
  if (!(srcAspect > 0) || !(dstAspect > 0) || !Number.isFinite(srcAspect) || !Number.isFinite(dstAspect)) {
    return { x: 1, y: 1 };
  }
  return srcAspect > dstAspect ? { x: dstAspect / srcAspect, y: 1 } : { x: 1, y: srcAspect / dstAspect };
}

/** Everything the background pass uses to place the video in the low-res target. */
export interface VideoFit {
  /** Cover-fit UV scale about the image centre (see coverFit). */
  scale: { x: number; y: number };
  /** Horizontally mirrored (selfie view). */
  mirror: boolean;
}

/**
 * Map a normalised video coordinate to the low-res target's NDC, with the same cover-fit crop and
 * mirror as the background pass (fullscreen.vert.glsl). (u, v) is in [0, 1] with the origin at the
 * TOP-LEFT of the UNMIRRORED video frame, like a MediaPipe landmark's x, y. Result NDC has +y up;
 * points cropped out by the cover fit land outside [-1, 1].
 */
export function videoToNdc(u: number, v: number, fit: VideoFit): { x: number; y: number } {
  const s = fit.mirror ? 1 - u : u; // position along the screen's x axis in unmirrored texture space
  return {
    x: ((s - 0.5) / fit.scale.x) * 2,
    y: ((0.5 - v) / fit.scale.y) * 2,
  };
}
