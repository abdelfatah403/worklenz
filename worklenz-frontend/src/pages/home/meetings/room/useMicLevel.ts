import React, { useEffect, useState } from 'react';

const STEPS = 14;
const FRAME_MS = 80;

/**
 * Watches a microphone track and calls back with its 0–1 loudness about 12 times a second.
 * The audio is read in a loop outside React; callers decide what (if anything) to re-render.
 */
function watchLevel(track: MediaStreamTrack, onLevel: (level: number) => void): () => void {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return () => undefined;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const data = new Uint8Array(analyser.frequencyBinCount);
  const id = window.setInterval(() => {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const v of data) sum += ((v - 128) / 128) ** 2;
    onLevel(Math.min(1, Math.sqrt(sum / data.length) * 4));
  }, FRAME_MS);
  return () => {
    window.clearInterval(id);
    source.disconnect();
    void ctx.close();
  };
}

/**
 * Loudness in 1/14 steps: the component only re-renders when the shown bars change.
 * Keep it in a small component (a meter), not in a whole screen.
 */
export function useMicLevel(track: MediaStreamTrack | null | undefined): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!track) return;
    return watchLevel(track, level => setStep(Math.round(level * STEPS)));
  }, [track]);
  return track ? step / STEPS : 0;
}

/**
 * True while someone is talking into the mic. Flips on at once and off after a short pause, so a
 * screen using it re-renders a few times per sentence, not every frame.
 */
export function useMicHeard(track: MediaStreamTrack | null | undefined): boolean {
  const [heard, setHeard] = useState(false);
  useEffect(() => {
    if (!track) return;
    let lastLoud = 0;
    const stop = watchLevel(track, level => {
      const now = Date.now();
      if (level > 0.08) lastLoud = now;
      setHeard(now - lastLoud < 700);
    });
    return () => {
      stop();
      setHeard(false);
    };
  }, [track]);
  return track ? heard : false;
}

/** Level bars that redraw on their own, without re-rendering the screen around them. */
export const MicBars: React.FC<{
  track: MediaStreamTrack | null | undefined;
  className: string;
  label: string;
  /** Bar heights (like a small equaliser) instead of equal bars that light up. */
  variant?: 'bars' | 'wave';
  active?: boolean;
}> = ({ track, className, label, variant = 'bars', active = true }) => {
  const level = useMicLevel(track);
  const shown = active ? level : 0;
  return React.createElement(
    'span',
    {
      className,
      role: 'meter',
      'aria-label': label,
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      'aria-valuenow': Math.round(shown * 100),
    },
    variant === 'wave'
      ? [0.15, 0.3, 0.5, 0.3, 0.15].map((weight, i) =>
          React.createElement('i', {
            key: i,
            style: { height: `${4 + Math.min(1, shown * (1 + weight * 2)) * 16}px` },
            className: shown > 0.04 ? 'is-on' : '',
          })
        )
      : Array.from({ length: STEPS }).map((_, i) =>
          React.createElement('i', { key: i, className: shown * STEPS > i ? 'is-on' : '' })
        )
  );
};
