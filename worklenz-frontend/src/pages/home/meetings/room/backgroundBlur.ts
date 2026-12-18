import type { LocalVideoTrack } from 'livekit-client';

let supportCache: boolean | null = null;

/**
 * Whether this browser can blur the camera background (needs WebGL2 and OffscreenCanvas).
 * A cheap check, so the blur code itself only loads when someone switches it on.
 */
export function blurSupported(): boolean {
  if (supportCache !== null) return supportCache;
  try {
    supportCache =
      typeof window !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      !!document.createElement('canvas').getContext('webgl2');
  } catch {
    supportCache = false;
  }
  return supportCache;
}

/**
 * Turn the background blur on or off for a camera track. The blur add-on (and its model,
 * fetched from a CDN the first time) loads only when blur is first switched on.
 * Returns false when it could not be applied.
 */
export async function applyBlur(track: LocalVideoTrack, on: boolean): Promise<boolean> {
  try {
    const current = track.getProcessor();
    if (!on) {
      if (current) await track.stopProcessor();
      return true;
    }
    if (current) return true;
    const { BackgroundBlur, supportsBackgroundProcessors } =
      await import('@livekit/track-processors');
    if (!supportsBackgroundProcessors()) return false;
    await track.setProcessor(BackgroundBlur(12));
    return true;
  } catch {
    return false;
  }
}
