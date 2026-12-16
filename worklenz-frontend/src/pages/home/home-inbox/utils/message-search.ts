import { IChatSearchResult } from '@/types/home/team-chat.types';
import { IProjectUpdateCommentViewModel } from '@/types/project/project.types';

const SNIPPET_BEFORE = 30;

const toPlainText = (message: IProjectUpdateCommentViewModel): string => {
  const html = (message.content || '').replace(/<\/(p|li)>|<br\s*\/?>/gi, ' ');
  const text = new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
  const mentions = (message.mentions || []) as { user_name?: string; name?: string }[];
  return text
    .replace(/\{(\d+)\}/g, (placeholder, index) => {
      const name = mentions[Number(index)]?.user_name || mentions[Number(index)]?.name;
      return name ? `@${name}` : placeholder;
    })
    .replace(/\s+/g, ' ')
    .trim();
};

/** Searches messages that are already loaded. Newest first, like the server does. */
export const searchLoadedMessages = (
  messages: IProjectUpdateCommentViewModel[],
  query: string
): IChatSearchResult[] => {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return messages
    .filter(message => message.id && !message.is_deleted)
    .map(message => {
      const file = message.attachments?.find(
        item => !item.type?.startsWith('audio/') && item.name?.toLowerCase().includes(needle)
      );
      return {
        id: message.id!,
        created_by: message.created_by,
        avatar_url: message.avatar_url,
        created_at: message.created_at,
        text: [toPlainText(message), file && `📎 ${file.name}`].filter(Boolean).join(' '),
      };
    })
    .filter(result => result.text.toLowerCase().includes(needle))
    .reverse();
};

/** Cuts a long text so it starts shortly before the match, and splits it to mark the matches. */
export const splitMatches = (text: string, query: string): { text: string; isMatch: boolean }[] => {
  const needle = query.trim();
  if (!needle) return [{ text, isMatch: false }];
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  const start = at > SNIPPET_BEFORE ? at - SNIPPET_BEFORE : 0;
  const snippet = `${start ? '…' : ''}${text.slice(start, start + 200)}`;
  const pattern = new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  // Splitting on a captured group puts the matches at the odd positions.
  return snippet
    .split(pattern)
    .map((part, index) => ({ text: part, isMatch: index % 2 === 1 }))
    .filter(part => part.text);
};
