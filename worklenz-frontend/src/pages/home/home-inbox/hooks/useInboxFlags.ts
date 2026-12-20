import { useCallback, useEffect, useRef, useState } from 'react';
import { TEAM_CHAT_SOCKET } from '@/api/team-chats/chat-thread-api';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { useSocket } from '@/socket/socketContext';
import { IInboxChatFlags } from '@/types/home/team-chat.types';

export type InboxFlag = 'is_favorite' | 'is_archived' | 'is_muted';
type FlagMap = Record<string, Pick<IInboxChatFlags, InboxFlag>>;
const NO_FLAGS = { is_favorite: false, is_archived: false, is_muted: false };

/** Which chats the user archived, muted or marked as favorite. Saved on the server, for every device. */
export const useInboxFlags = () => {
  const { socket } = useSocket();
  const [flags, setFlags] = useState<FlagMap>({});
  const flagsRef = useRef(flags);
  flagsRef.current = flags;

  const apply = useCallback(({ key, is_favorite, is_archived, is_muted }: IInboxChatFlags) => {
    setFlags(prev => ({ ...prev, [key]: { is_favorite, is_archived, is_muted } }));
  }, []);

  useEffect(() => {
    const fetchFlags = async () => {
      try {
        const res = await teamChatsApiService.getFlags();
        if (!res.done) return;
        setFlags(Object.fromEntries((res.body || []).map(({ key, ...value }) => [key, value])));
      } catch {
        // the list still works without them; a reconnect fetches again
      }
    };
    void fetchFlags();
    if (!socket) return;
    socket.on(TEAM_CHAT_SOCKET.FLAGS, apply);
    socket.on('connect', fetchFlags);
    return () => {
      socket.off(TEAM_CHAT_SOCKET.FLAGS, apply);
      socket.off('connect', fetchFlags);
    };
  }, [socket, apply]);

  const toggleFlag = useCallback(
    async (key: string, flag: InboxFlag) => {
      const before = flagsRef.current[key] || NO_FLAGS;
      const change = { [flag]: !before[flag] };
      apply({ key, ...before, ...change });
      try {
        const res = await teamChatsApiService.setFlags(key, change);
        if (!res.done) throw new Error(res.message || '');
      } catch {
        apply({ key, ...before }); // the API client has shown the error
      }
    },
    [apply]
  );

  return { flags, toggleFlag };
};
