/** Helpers for recording voice messages in chat. */

/** Recording formats to try, best first. Safari only records MP4 (AAC). */
const CANDIDATE_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

const EXTENSION_BY_MIME: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
};

export const VOICE_FILE_PREFIX = 'voice-message-';

/** Longest voice message, in seconds. Recording stops by itself at this point. */
export const MAX_VOICE_SECONDS = 5 * 60;

/** The first recording format this browser supports, or '' to let it choose. */
export const pickRecordingMimeType = (
  isSupported: (mimeType: string) => boolean = type =>
    typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)
): string => CANDIDATE_MIME_TYPES.find(type => isSupported(type)) ?? '';

/** "audio/webm;codecs=opus" -> "audio/webm" */
export const baseMimeType = (mimeType: string): string =>
  (mimeType.split(';')[0] || '').trim().toLowerCase();

const pad = (value: number) => String(value).padStart(2, '0');

/** e.g. voice-message-20261208-151530.webm */
export const buildVoiceFileName = (mimeType: string, date: Date = new Date()): string => {
  const extension = EXTENSION_BY_MIME[baseMimeType(mimeType)] ?? 'webm';
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${VOICE_FILE_PREFIX}${stamp}.${extension}`;
};

/** True for files produced by the chat voice recorder (whatever their extension). */
export const isVoiceMessageName = (name?: string | null): boolean => {
  if (!name) return false;
  const fileName = name.split('?')[0].split('#')[0].split('/').pop() ?? '';
  return fileName.toLowerCase().startsWith(VOICE_FILE_PREFIX);
};

/** 75 -> "1:15" */
export const formatDuration = (totalSeconds: number): string => {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
};
