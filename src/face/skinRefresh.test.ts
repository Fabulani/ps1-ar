import { describe, expect, it } from 'vitest';
import { SKIN_REFRESH_MS, skinRefreshDue } from './skinRefresh';

describe('skinRefreshDue', () => {
  const never = { atMs: -Infinity, bakes: 0 };

  it('waits for the first bake', () => {
    expect(skinRefreshDue(1000, 0, never)).toBe(false);
  });

  it('refreshes at once when a bake exists and nothing was read yet', () => {
    expect(skinRefreshDue(0, 1, never)).toBe(true);
  });

  it('is throttled to once per interval', () => {
    const last = { atMs: 5000, bakes: 3 };
    expect(skinRefreshDue(5000 + SKIN_REFRESH_MS - 1, 10, last)).toBe(false);
    expect(skinRefreshDue(5000 + SKIN_REFRESH_MS, 10, last)).toBe(true);
  });

  it('needs the bake counter to have moved', () => {
    const last = { atMs: 0, bakes: 7 };
    expect(skinRefreshDue(60_000, 7, last)).toBe(false);
    expect(skinRefreshDue(60_000, 8, last)).toBe(true);
  });

  it('also accepts a counter that went down (the atlas was resized and restarted at 0)', () => {
    expect(skinRefreshDue(60_000, 1, { atMs: 0, bakes: 40 })).toBe(true);
    expect(skinRefreshDue(60_000, 0, { atMs: 0, bakes: 40 })).toBe(false);
  });

  it('defaults to one second', () => {
    expect(SKIN_REFRESH_MS).toBe(1000);
  });
});
