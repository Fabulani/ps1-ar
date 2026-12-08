/** Default clip name (without extension), looked up under `<base>replay/`. */
const DEFAULT_CLIP = 'replay/face';

/**
 * Clip URLs to try, in order. An explicit `?replay=` URL is used alone; otherwise face.webm and face.mp4 under the
 * Vite base URL, the one this browser can play first (Safari without VP8/VP9 webm prefers mp4).
 */
export function replayCandidates(base: string, override: string | null, canPlay: (type: string) => string): string[] {
  if (override) return [override];
  const root = base.endsWith('/') ? base : `${base}/`;
  const webm = `${root}${DEFAULT_CLIP}.webm`;
  const mp4 = `${root}${DEFAULT_CLIP}.mp4`;
  const webmOk = canPlay('video/webm; codecs="vp8"') !== '' || canPlay('video/webm; codecs="vp9"') !== '';
  const mp4Ok = canPlay('video/mp4; codecs="avc1.42E01E"') !== '';
  return !webmOk && mp4Ok ? [mp4, webm] : [webm, mp4];
}

export function replayNotFoundMessage(url: string): string {
  return `Replay clip not found: ${url}. Add public/replay/face.webm or pass ?replay=<url>.`;
}
