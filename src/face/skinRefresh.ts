/** The skin colour is read back from the GPU at most this often (the readback stalls the pipeline). */
export const SKIN_REFRESH_MS = 1000;

/** When the skin colour was last read and the atlas' bake counter at that time. */
export interface SkinRead {
  atMs: number;
  bakes: number;
}

/**
 * Whether the skin colour should be read from the atlas now: at least `intervalMs` since the last read, the atlas has
 * baked something, and its bake counter differs from the last read (it also restarts at 0 when the atlas is resized, so it
 * is a "changed" test, not "greater").
 */
export function skinRefreshDue(nowMs: number, bakes: number, last: SkinRead, intervalMs = SKIN_REFRESH_MS): boolean {
  return bakes > 0 && bakes !== last.bakes && nowMs - last.atMs >= intervalMs;
}
