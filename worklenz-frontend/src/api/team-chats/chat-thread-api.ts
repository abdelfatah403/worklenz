import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { SocketEvents } from '@/shared/socket-events';
import { teamChatsApiService } from './team-chats.api.service';

/** What a message thread belongs to: a project, or a personal/group chat. */
export type ChatThreadKind = 'project' | 'chat';

export interface ChatThreadRef {
  id: string;
  kind: ChatThreadKind;
}

/** Messages per page of a personal/group chat (matches the backend). Project threads load whole. */
export const CHAT_PAGE_SIZE = 100;

export const getChatThreadApi = (kind: ChatThreadKind) =>
  kind === 'chat' ? teamChatsApiService : projectCommentsApiService;

/** String socket events of personal/group chats (matches TEAM_CHAT_SOCKET in the backend). */
export const TEAM_CHAT_SOCKET = {
  MESSAGE: 'team_chat:message',
  REACTION: 'team_chat:reaction',
  EDITED: 'team_chat:edited',
  DELETED: 'team_chat:deleted',
  PIN: 'team_chat:pin',
  UPDATED: 'team_chat:updated',
  REMOVED: 'team_chat:removed',
  FLAGS: 'team_chat:flags',
} as const;

/** Socket event names of a thread, by what happened. */
export const getChatThreadEvents = (kind: ChatThreadKind) =>
  kind === 'chat'
    ? {
        message: [TEAM_CHAT_SOCKET.MESSAGE],
        reaction: [TEAM_CHAT_SOCKET.REACTION],
        edited: TEAM_CHAT_SOCKET.EDITED,
        deleted: TEAM_CHAT_SOCKET.DELETED,
        pin: TEAM_CHAT_SOCKET.PIN,
      }
    : {
        message: [SocketEvents.NEW_PROJECT_COMMENT_RECEIVED.toString()],
        reaction: [
          SocketEvents.PROJECT_COMMENT_REACTION_ADDED.toString(),
          SocketEvents.PROJECT_COMMENT_REACTION_REMOVED.toString(),
        ],
        edited: SocketEvents.PROJECT_COMMENT_EDITED.toString(),
        deleted: SocketEvents.PROJECT_COMMENT_DELETED.toString(),
        pin: SocketEvents.PROJECT_COMMENT_PIN_CHANGED.toString(),
      };
