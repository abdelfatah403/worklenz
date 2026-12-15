import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ChatMediaAttachment, isAudioAttachment, isVideoAttachment } from './ChatMediaAttachment';

describe('ChatMediaAttachment audio', () => {
  it('treats recorded voice messages and audio files as audio', () => {
    // by MIME type (project chat stores it)
    expect(isAudioAttachment('audio/webm', 'anything.webm')).toBe(true);
    // by name only (client chat has no stored type)
    expect(isAudioAttachment(null, 'voice-message-20261208-150509.webm')).toBe(true);
    expect(isAudioAttachment(undefined, 'https://cdn.example/x/voice-message-1.ogg?sig=1')).toBe(true);
    expect(isAudioAttachment(null, 'briefing.mp3')).toBe(true);
  });

  it('keeps videos as videos', () => {
    expect(isAudioAttachment('video/webm', 'voice-message-looking-name.webm')).toBe(false);
    expect(isAudioAttachment(null, 'walkthrough.webm')).toBe(false);
    expect(isVideoAttachment(null, 'walkthrough.webm')).toBe(true);
    expect(isAudioAttachment(null, 'plan.pdf')).toBe(false);
  });

  it('renders an audio player for a voice message', () => {
    const { container } = render(
      <ChatMediaAttachment
        url="https://files.example/voice-message-20261208-150509.webm"
        name="voice-message-20261208-150509.webm"
        type="audio/webm"
        fallbackLabel="Attachment"
      />
    );
    const audio = container.querySelector('audio');
    expect(audio).not.toBeNull();
    expect(audio?.getAttribute('src')).toBe('https://files.example/voice-message-20261208-150509.webm');
    // Custom player: the native element is hidden, our own play button drives it.
    expect(audio?.hasAttribute('controls')).toBe(false);
    expect(container.querySelector('.voice-player-toggle')).not.toBeNull();
    expect(container.querySelector('video')).toBeNull();
  });

  it('still renders a video player for a screen recording', () => {
    const { container } = render(
      <ChatMediaAttachment url="https://files.example/walkthrough.webm" name="walkthrough.webm" fallbackLabel="Attachment" />
    );
    expect(container.querySelector('video')).not.toBeNull();
    expect(container.querySelector('audio')).toBeNull();
  });
});
