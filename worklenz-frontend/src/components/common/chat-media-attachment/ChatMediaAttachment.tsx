import React from 'react';
import { Image } from '@/shared/antd-imports';
import { PaperClipOutlined } from '@ant-design/icons';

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

export interface ChatMediaAttachmentProps {
  url: string;
  name?: string | null;
  type?: string | null;
  fallbackLabel: string;
}

export const ChatMediaAttachment: React.FC<ChatMediaAttachmentProps> = ({
  url,
  name,
  type,
  fallbackLabel,
}) => {
  const displayName = name || fallbackLabel;
  const isImage = isImageAttachment(type, name || url);
  const isVideo = !isImage && isVideoAttachment(type, name || url);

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
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="chat-msg-attachment"
    >
      <PaperClipOutlined />
      <span className="chat-msg-attachment-name">{displayName}</span>
    </a>
  );
};
