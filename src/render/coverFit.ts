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
