import { useEffect } from 'react';
import homePageApi from '@/api/home-page/home-page.api.service';
import { clientPortalApi } from '@/api/client-portal/client-portal-api';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { TEAM_CHAT_SOCKET } from '@/api/team-chats/chat-thread-api';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAuthService } from '@/hooks/useAuth';
import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import type { IServerResponse } from '@/types/common.types';
import { canUseFeature } from '@/utils/subscription-utils';
import { toClientConversations } from './useInboxConversations';

/** A burst of messages asks the server once. */
const REFETCH_DELAY_MS = 1000;

const REFETCH_EVENTS = [
  SocketEvents.NEW_PROJECT_COMMENT_RECEIVED.toString(),
  TEAM_CHAT_SOCKET.MESSAGE,
  TEAM_CHAT_SOCKET.UPDATED,
  TEAM_CHAT_SOCKET.REMOVED,
  TEAM_CHAT_SOCKET.FLAGS,
  'connect',
];

/** What can't be loaded counts as nothing unread. */
export const rowsOf = async <T>(request: Promise<IServerResponse<T[]>>): Promise<T[]> => {
  try {
    return (await request).body || [];
  } catch {
    return [];
  }
};

const api = homePageApi.injectEndpoints({
  endpoints: builder => ({
    /** Unread messages in every kind of chat, without archived and muted ones. The argument: client chats too. */
    getInboxUnread: builder.query<number, boolean>({
      queryFn: async (withClients, { dispatch }) => {
        const [projects, chats, flags, clients] = await Promise.all([
          rowsOf(projectCommentsApiService.getInboxConversations()),
          rowsOf(teamChatsApiService.getChats()),
          rowsOf(teamChatsApiService.getFlags()),
          withClients
            ? dispatch(
                clientPortalApi.endpoints.getOrganizationChats.initiate(
                  {},
                  { forceRefetch: true, subscribe: false }
                )
              ).then(({ data }) => toClientConversations(data))
            : [],
        ]);
        const quiet = new Set(
          flags.filter(flag => flag.is_archived || flag.is_muted).map(flag => flag.key)
        );
        const counts = [
          ...[...projects, ...chats].map(({ id, unread_count }) => ({ key: id, unread_count })),
          ...clients.map(chat => ({
            key: chat.clientId || chat.id,
            unread_count: chat.unreadCount || 0,
          })),
        ];
        return {
          data: counts.reduce(
            (sum, { key, unread_count }) => sum + (quiet.has(key) ? 0 : unread_count || 0),
            0
          ),
        };
      },
    }),
  }),
});

const useSeesClientChats = () =>
  canUseFeature(useAuthService().getCurrentSession(), 'client_portal_chats');

/** Calls `refetch` soon after a message arrives or a chat is read, here or on another device. */
export const useRefetchOnMessages = (refetch: () => unknown, extraEvent?: string) => {
  const { socket } = useSocket();

  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout>;
    const refetchSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(refetch, REFETCH_DELAY_MS);
    };
    const events = extraEvent ? [...REFETCH_EVENTS, extraEvent] : REFETCH_EVENTS;
    events.forEach(event => socket.on(event, refetchSoon));
    return () => {
      clearTimeout(timer);
      events.forEach(event => socket.off(event, refetchSoon));
    };
  }, [socket, refetch, extraEvent]);
};

/** How many messages wait in the Inbox, kept live for the count on its menu item. */
export const useInboxUnread = (): number => {
  const { data = 0, refetch } = api.useGetInboxUnreadQuery(useSeesClientChats(), {
    refetchOnMountOrArgChange: true,
  });
  useRefetchOnMessages(refetch);
  return data;
};

/** The open Inbox knows first when something is read: this passes its count to the menu item. */
export const useShareInboxUnread = (count: number, ready: boolean) => {
  const dispatch = useAppDispatch();
  const withClients = useSeesClientChats();
  useEffect(() => {
    if (ready) void dispatch(api.util.upsertQueryData('getInboxUnread', withClients, count));
  }, [dispatch, withClients, count, ready]);
};
