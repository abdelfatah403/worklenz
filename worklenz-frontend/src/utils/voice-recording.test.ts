import { describe, expect, it } from 'vitest';

import {
  baseMimeType,
  buildVoiceFileName,
  formatDuration,
  isVoiceMessageName,
  pickRecordingMimeType,
} from './voice-recording';

describe('voice-recording helpers', () => {
  it('picks the first recording format the browser supports', () => {
    expect(pickRecordingMimeType(() => true)).toBe('audio/webm;codecs=opus');
    expect(pickRecordingMimeType(type => type === 'audio/mp4')).toBe('audio/mp4'); // Safari
    expect(pickRecordingMimeType(() => false)).toBe('');
  });

  it('names the file after the time and the recorded format', () => {
    const at = new Date(2026, 11, 8, 15, 5, 9);
    expect(buildVoiceFileName('audio/webm;codecs=opus', at)).toBe('voice-message-20261208-150509.webm');
    expect(buildVoiceFileName('audio/ogg', at)).toBe('voice-message-20261208-150509.ogg');
    expect(buildVoiceFileName('audio/mp4', at)).toBe('voice-message-20261208-150509.m4a');
    expect(buildVoiceFileName('', at)).toBe('voice-message-20261208-150509.webm');
  });

  it('recognises voice messages by name, also inside a storage URL', () => {
    expect(isVoiceMessageName('voice-message-20261208-150509.webm')).toBe(true);
    expect(isVoiceMessageName('https://files.example/team/p1/voice-message-1.webm?sig=abc')).toBe(true);
    expect(isVoiceMessageName('walkthrough.webm')).toBe(false);
    expect(isVoiceMessageName(null)).toBe(false);
  });

  it('strips codec parameters and formats durations', () => {
    expect(baseMimeType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(75.9)).toBe('1:15');
  });
});
