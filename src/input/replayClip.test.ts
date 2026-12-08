import { describe, it, expect } from 'vitest';
import { replayCandidates, replayNotFoundMessage } from './replayClip';

const both = () => 'maybe';
const mp4Only = (type: string) => (type.includes('mp4') ? 'maybe' : '');
const nothing = () => '';

describe('replayCandidates', () => {
  it('defaults to face.webm then face.mp4 under the base URL', () => {
    expect(replayCandidates('/ps1-ar/', null, both)).toEqual(['/ps1-ar/replay/face.webm', '/ps1-ar/replay/face.mp4']);
  });
  it('puts mp4 first where webm is not playable (Safari)', () => {
    expect(replayCandidates('/ps1-ar/', null, mp4Only)).toEqual(['/ps1-ar/replay/face.mp4', '/ps1-ar/replay/face.webm']);
  });
  it('falls back to webm first when neither type is reported playable', () => {
    expect(replayCandidates('/', null, nothing)[0]).toBe('/replay/face.webm');
  });
  it('handles a base without a trailing slash', () => {
    expect(replayCandidates('/ps1-ar', null, both)[0]).toBe('/ps1-ar/replay/face.webm');
  });
  it('uses only the override when given', () => {
    expect(replayCandidates('/ps1-ar/', '/__fixture/replay.webm', both)).toEqual(['/__fixture/replay.webm']);
  });
});

describe('replayNotFoundMessage', () => {
  it('names the url and the two ways out', () => {
    expect(replayNotFoundMessage('/x/a.webm')).toBe(
      'Replay clip not found: /x/a.webm. Add public/replay/face.webm or pass ?replay=<url>.',
    );
  });
});
