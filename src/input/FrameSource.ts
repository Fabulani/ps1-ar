export type Facing = 'user' | 'environment' | 'none';

/**
 * Anything that can feed pixels to the pipeline: the real camera, or a procedural canvas
 * (test pattern) so tests and demos run without camera hardware.
 */
export interface FrameSource {
  readonly kind: 'camera' | 'pattern' | 'replay';
  /** True for sources backed by a real face video (camera, replay): the face tracker reads them and the live head is built. */
  readonly tracked: boolean;
  /** Element uploaded to a texture: a video for the camera, a canvas for procedural sources. */
  readonly element: HTMLVideoElement | HTMLCanvasElement;
  /** Current pixel size of the source; 0 until the first frame is available. May change at runtime (rotation). */
  readonly width: number;
  readonly height: number;
  readonly facing: Facing;
  /** Draw horizontally mirrored (selfie view). */
  readonly mirror: boolean;
  /** Canvas sources: true if the contents change over time and must be re-uploaded every frame. */
  readonly dynamic: boolean;
  /** Called once per rendered frame, before the texture upload. */
  update(timeMs: number): void;
  dispose(): void;
}

/** Selfie view: mirror the front camera only. */
export function mirrorFor(facing: Facing): boolean {
  return facing === 'user';
}
