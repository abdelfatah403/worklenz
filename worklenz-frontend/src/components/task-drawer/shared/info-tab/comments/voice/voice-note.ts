/** Voice notes are ordinary comment attachments whose file name says so: voice-note-<seconds>s-<time>.<ext>. */

const VOICE_NAME = /^voice-note-(\d+)s-/i;
const AUDIO_TYPES = new Set(['webm', 'ogg', 'oga', 'm4a', 'mp4', 'mp3', 'wav', 'aac', 'opus']);

export const MAX_VOICE_SECONDS = 5 * 60;

/** A recording's file name; the length is kept in it because recorded webm files often report no duration. */
export const voiceNoteFileName = (seconds: number, extension: string) =>
  `voice-note-${Math.max(1, Math.round(seconds))}s-${Date.now()}.${extension}`;

export const isVoiceNote = (attachment: { name?: string; type?: string }) =>
  VOICE_NAME.test(attachment.name || '') && AUDIO_TYPES.has((attachment.type || '').toLowerCase());

export const voiceNoteSeconds = (name?: string) => Number(VOICE_NAME.exec(name || '')?.[1] || 0);

/** "0:07", "1:42". */
export const formatClock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** The first audio format this browser can record, with the file extension to save it under. */
export const pickRecordingFormat = (): { mimeType: string; extension: string } | null => {
  if (typeof MediaRecorder === 'undefined') return null;
  const options = [
    { mimeType: 'audio/webm;codecs=opus', extension: 'webm' },
    { mimeType: 'audio/webm', extension: 'webm' },
    { mimeType: 'audio/mp4', extension: 'm4a' },
    { mimeType: 'audio/ogg;codecs=opus', extension: 'ogg' },
  ];
  return options.find(option => MediaRecorder.isTypeSupported(option.mimeType)) ?? null;
};
