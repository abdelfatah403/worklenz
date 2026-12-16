import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import { TEAM_CHAT_SOCKET } from '@/api/team-chats/chat-thread-api';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { useSocket } from '@/socket/socketContext';
import {
  ITeamChat,
  ITeamChatMessagePayload,
  ITeamChatMessageRefPayload,
} from '@/types/home/team-chat.types';

/** A personal chat that was opened but has no message yet: only this browser knows it. */
const isDraft = (chat: ITeamChat) => chat.type === 'direct' && !chat.last_message_id;

/** The signed-in user's personal and group chats, kept live over the socket. */
export const useTeamChats = (
  userId: string | undefined,
  openIdRef: MutableRefObject<string | null>
) => {
  const { socket } = useSocket();
  const [chats, setChats] = useState<ITeamChat[]>([]);
  const [loading, setLoading] = useState(true);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;

  const fetchChats = useCallback(async () => {
    try {
      const res = await teamChatsApiService.getChats();
      if (!res.done) return;
      const rows = res.body || [];
      const ids = new Set(rows.map(chat => chat.id));
      setChats(prev => [...prev.filter(chat => isDraft(chat) && !ids.has(chat.id)), ...rows]);
    } catch {
      // keep the current list; the next event or reconnect fetches again
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchChats();
  }, [fetchChats]);

  /** Adds a chat the user just opened, created or changed, or replaces the row it already has. */
  const upsertChat = useCallback((chat: ITeamChat) => {
    setChats(prev => [chat, ...prev.filter(item => item.id !== chat.id)]);
  }, []);

  const removeChat = useCallback((chatId: string) => {
    setChats(prev => prev.filter(chat => chat.id !== chatId));
  }, []);

  const markRead = useCallback((chatId: string) => {
    setChats(prev => prev.map(chat => (chat.id === chatId ? { ...chat, unread_count: 0 } : chat)));
    teamChatsApiService.markConversationRead(chatId).catch(() => {});
  }, []);

  useEffect(() => {
    if (!socket) return;
    const isOpen = (chatId: string) =>
      openIdRef.current === chatId && document.visibilityState === 'visible';

    const onMessage = ({ chat_id: chatId, message, preview }: ITeamChatMessagePayload) => {
      if (!chatsRef.current.some(chat => chat.id === chatId)) {
        void fetchChats(); // the first message of a chat someone else started
        return;
      }
      const isUnread = message.user_id !== userId && !isOpen(chatId);
      setChats(prev =>
        prev.map(chat =>
          chat.id === chatId
            ? {
                ...chat,
                last_message_id: message.id,
                last_at: message.created_at,
                last_preview: preview,
                author_id: message.user_id,
                author_name: message.created_by,
                unread_count: isUnread ? chat.unread_count + 1 : chat.unread_count,
              }
            : chat
        )
      );
    };

    // Only the last message shows in the list.
    const onMessageChanged = ({ comment_id, chat_id }: ITeamChatMessageRefPayload) => {
      const chat = chatsRef.current.find(item => item.id === chat_id);
      if (chat?.last_message_id === comment_id) void fetchChats();
    };
    const onRemoved = ({ chat_id }: { chat_id: string }) => removeChat(chat_id);
    const refetch = () => void fetchChats();
    const onVisible = () => {
      const open = chatsRef.current.find(chat => chat.id === openIdRef.current);
      if (document.visibilityState === 'visible' && open?.unread_count) markRead(open.id);
    };

    socket.on(TEAM_CHAT_SOCKET.MESSAGE, onMessage);
    socket.on(TEAM_CHAT_SOCKET.EDITED, onMessageChanged);
    socket.on(TEAM_CHAT_SOCKET.DELETED, onMessageChanged);
    socket.on(TEAM_CHAT_SOCKET.UPDATED, refetch);
    socket.on(TEAM_CHAT_SOCKET.REMOVED, onRemoved);
    socket.on('connect', refetch);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      socket.off(TEAM_CHAT_SOCKET.MESSAGE, onMessage);
      socket.off(TEAM_CHAT_SOCKET.EDITED, onMessageChanged);
      socket.off(TEAM_CHAT_SOCKET.DELETED, onMessageChanged);
      socket.off(TEAM_CHAT_SOCKET.UPDATED, refetch);
      socket.off(TEAM_CHAT_SOCKET.REMOVED, onRemoved);
      socket.off('connect', refetch);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [socket, userId, openIdRef, fetchChats, removeChat, markRead]);

  return { chats, loading, upsertChat, removeChat, markRead };
};
