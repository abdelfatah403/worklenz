import React from 'react';
import { Image } from '@/shared/antd-imports';
import { PaperClipOutlined } from '@ant-design/icons';
import { isVoiceMessageName } from '@/utils/voice-recording';
import VoiceMessagePlayer from '@/components/common/voice-message-player/VoiceMessagePlayer';

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'avif',
  'bmp',
  'heic',
  'heif',
]);

const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'webm',
  'ogg',
  'ogv',
  'mov',
  'avi',
  'mkv',
  'm4v',
  '3gp',
  'mpeg',
  'mpg',
]);

// Extensions that are always audio. `webm`, `ogg` and `mp4` can hold either
// audio or video, so for those the MIME type or a voice-message name decides.
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'aac', 'oga', 'opus', 'flac', 'weba']);

const getFileExtension = (nameOrUrl?: string | null): string => {
  if (!nameOrUrl) return '';
  const clean = nameOrUrl.split('?')[0].split('#')[0];
  const parts = clean.split('.');
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
};

export const isImageAttachment = (type?: string | null, nameOrUrl?: string | null): boolean => {
  if (type && type.toLowerCase().startsWith('image/')) return true;
  return IMAGE_EXTENSIONS.has(getFileExtension(nameOrUrl));
};

export const isVideoAttachment = (type?: string | null, nameOrUrl?: string | null): boolean => {
  if (type && type.toLowerCase().startsWith('video/')) return true;
  return VIDEO_EXTENSIONS.has(getFileExtension(nameOrUrl));
};

export const isAudioAttachment = (type?: string | null, nameOrUrl?: string | null): boolean => {
  if (type && type.toLowerCase().startsWith('audio/')) return true;
  if (type && type.toLowerCase().startsWith('video/')) return false;
  return isVoiceMessageName(nameOrUrl) || AUDIO_EXTENSIONS.has(getFileExtension(nameOrUrl));
};

export interface ChatMediaAttachmentProps {
  url: string;
  name?: string | null;
  type?: string | null;
  fallbackLabel: string;
  /** Sender of the message, shown beside a voice clip. */
  avatarUrl?: string | null;
  avatarName?: string | null;
}

export const ChatMediaAttachment: React.FC<ChatMediaAttachmentProps> = ({
  url,
  name,
  type,
  fallbackLabel,
  avatarUrl,
  avatarName,
}) => {
  const displayName = name || fallbackLabel;
  const isImage = isImageAttachment(type, name || url);
  // Checked before video: a recorded voice message is an audio-only .webm/.ogg file.
  const isAudio = !isImage && isAudioAttachment(type, name || url);
  const isVideo = !isImage && !isAudio && isVideoAttachment(type, name || url);

  if (isImage) {
    return (
      <div className="chat-msg-media-wrapper">
        <Image
          src={url}
          alt={displayName}
          className="chat-msg-media-image"
          style={{
            maxWidth: 280,
            maxHeight: 240,
            borderRadius: 8,
            objectFit: 'cover',
            display: 'block',
          }}
        />
      </div>
    );
  }

  if (isAudio) {
    return (
      <div className="chat-msg-media-wrapper">
        <VoiceMessagePlayer
          src={url}
          label={displayName}
          avatarUrl={avatarUrl}
          avatarName={avatarName}
          className="chat-msg-media-audio"
        />
      </div>
    );
  }

  if (isVideo) {
    return (
      <div className="chat-msg-media-wrapper">
        <video
          src={url}
          controls
          preload="metadata"
          playsInline
          aria-label={displayName}
          className="chat-msg-media-video"
        />
      </div>
    );
  }

  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="chat-msg-attachment">
      <PaperClipOutlined />
      <span className="chat-msg-attachment-name">{displayName}</span>
    </a>
  );
};
