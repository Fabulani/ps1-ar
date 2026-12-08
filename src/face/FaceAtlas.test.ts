import { describe, expect, it } from 'vitest';
import { ATLAS_SIZES, DEFAULT_ATLAS_SIZE } from './FaceAtlas';

describe('atlas size', () => {
  it('defaults to 256, and 64 / 128 / 256 stay selectable', () => {
    expect(DEFAULT_ATLAS_SIZE).toBe(256);
    expect([...ATLAS_SIZES]).toEqual([64, 128, 256]);
  });
});
