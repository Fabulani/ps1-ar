export type SourceTexturePlan =
  /** No texture yet and no frame: nothing to draw. */
  | 'skip'
  /** Size momentarily reads 0 (stream glitch): keep drawing the last texture as it was. */
  | 'hold'
  | 'create'
  /** Canvas textures use immutable storage in three and cannot change size: dispose and rebuild. */
  | 'recreate'
  | 'reuse';

/**
 * Decide what to do with the source texture this frame. Video textures are uploaded with
 * texImage2D, so three handles a changed video size (rotation) by itself and they are reused.
 */
export function planSourceTexture(
  width: number,
  height: number,
  isVideo: boolean,
  current: { width: number; height: number } | null,
): SourceTexturePlan {
  if (!(width > 0) || !(height > 0)) return current ? 'hold' : 'skip';
  if (!current) return 'create';
  if (!isVideo && (current.width !== width || current.height !== height)) return 'recreate';
  return 'reuse';
}
