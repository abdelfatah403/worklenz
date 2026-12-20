import type { IWorklenzNotification } from '@/types/notifications/notifications.types';

const INBOX_CHAT = /\/worklenz\/home\/inbox\?(chat|project)=([^&]+)/;

/**
 * The chat a notification is about, when it only says there is a new message. Those are shown together,
 * one per chat. A mention is not: it stays a notification of its own.
 */
export const getChatKey = ({ url, notification_type_key }: Pick<IWorklenzNotification, 'url' | 'notification_type_key'>) => {
  if (notification_type_key === 'PROJECT_COMMENT_MENTION') return null;
  const match = INBOX_CHAT.exec(url ?? '');
  return match && `${match[1]}:${match[2]}`;
};

const MAX_REMEMBERED = 200;
const seenUrls = new Set<string>();

/** False when this message was shown already: each one arrives over the socket and as a browser push. */
export const isNewChatAlert = (url: string): boolean => {
  if (seenUrls.has(url)) return false;
  seenUrls.add(url);
  if (seenUrls.size > MAX_REMEMBERED) seenUrls.delete(seenUrls.values().next().value as string);
  return true;
};
