import { describe, it, expect } from 'vitest';
import { mirrorFor } from './FrameSource';

describe('mirrorFor', () => {
  it('mirrors the front camera only (selfie view)', () => {
    expect(mirrorFor('user')).toBe(true);
    expect(mirrorFor('environment')).toBe(false);
    expect(mirrorFor('none')).toBe(false);
  });
});
