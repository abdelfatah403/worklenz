/**
 * Audible cue for notifications that arrive while Worklenz is open.
 *
 * The sound is synthesised with the Web Audio API instead of shipping an audio
 * file: nothing to download, no autoplay policy problems on first paint, and it
 * cannot fail because a static asset 404s.
 *
 * Browsers keep an AudioContext suspended until the page has received a user
 * gesture, so `initNotificationSound` arms a one-time unlock listener. That is
 * enough in practice: by the time a notification arrives the user has clicked
 * something in the app.
 */

const CHIME_NOTES = [
  { frequency: 880, startOffset: 0 },
  { frequency: 1318.51, startOffset: 0.11 },
];

const NOTE_DURATION_SECONDS = 0.32;
const MASTER_GAIN = 0.12;

let audioContext: AudioContext | null = null;
let hasBoundUnlockListeners = false;

const getAudioContext = (): AudioContext | null => {
  if (typeof window === 'undefined') return null;
  if (audioContext) return audioContext;

  const AudioContextCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioContextCtor) return null;

  try {
    audioContext = new AudioContextCtor();
  } catch {
    return null;
  }

  return audioContext;
};

/** Binds a one-time gesture listener so the chime is allowed to play later. */
export const initNotificationSound = (): void => {
  if (hasBoundUnlockListeners || typeof window === 'undefined') return;
  hasBoundUnlockListeners = true;

  const unlock = () => {
    const context = getAudioContext();
    if (context && context.state === 'suspended') {
      void context.resume();
    }
  };

  window.addEventListener('pointerdown', unlock, { once: true, passive: true });
  window.addEventListener('keydown', unlock, { once: true });
};

/** Plays a short two-tone chime. Safe to call even when audio is unavailable. */
export const playNotificationSound = (): void => {
  const context = getAudioContext();
  if (!context) return;

  if (context.state === 'suspended') {
    void context.resume();
  }

  const startTime = context.currentTime + 0.01;

  CHIME_NOTES.forEach(({ frequency, startOffset }) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    const noteStart = startTime + startOffset;
    const noteEnd = noteStart + NOTE_DURATION_SECONDS;

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, noteStart);

    // Fast attack then an exponential decay gives a soft "ding" rather than a beep.
    gain.gain.setValueAtTime(0.0001, noteStart);
    gain.gain.exponentialRampToValueAtTime(MASTER_GAIN, noteStart + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd);

    oscillator.connect(gain);
    gain.connect(context.destination);

    oscillator.start(noteStart);
    oscillator.stop(noteEnd + 0.02);
  });
};
