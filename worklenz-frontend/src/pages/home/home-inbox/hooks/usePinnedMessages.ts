import { useCallback, useEffect, useState } from 'react';
import {
  ChatThreadKind,
  getChatThreadApi,
  getChatThreadEvents,
} from '@/api/team-chats/chat-thread-api';
import { useSocket } from '@/socket/socketContext';
import { IPinnedProjectComment } from '@/types/home/inbox.types';

/** A thread's pinned messages, last pinned first. Kept current through the socket. */
export const usePinnedMessages = (threadId: string, kind: ChatThreadKind) => {
  const { socket } = useSocket();
  const [pinned, setPinned] = useState<IPinnedProjectComment[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchPinned = useCallback(async () => {
    try {
      const res = await getChatThreadApi(kind).getPinnedByProjectId(threadId);
      if (res.done) setPinned(res.body || []);
    } catch {
      // keep previous state
    } finally {
      setLoading(false);
    }
  }, [threadId, kind]);

  useEffect(() => {
    setLoading(true);
    void fetchPinned();
  }, [fetchPinned]);

  useEffect(() => {
    if (!socket) return;
    const onChanged = (payload?: { project_id?: string; chat_id?: string }) => {
      // An edited project message comes without its project's id.
      const changedId = payload?.chat_id || payload?.project_id;
      if (!changedId || changedId === threadId) void fetchPinned();
    };
    const events = getChatThreadEvents(kind);
    const names = [events.pin, events.edited, events.deleted, 'connect'];
    const refetch = () => void fetchPinned();
    names.forEach(name => socket.on(name, name === 'connect' ? refetch : onChanged));
    return () => names.forEach(name => socket.off(name, name === 'connect' ? refetch : onChanged));
  }, [socket, threadId, kind, fetchPinned]);

  const unpin = async (messageId: string) => {
    try {
      const res = await getChatThreadApi(kind).setPinned(messageId, threadId, false);
      if (res.done) setPinned(prev => prev.filter(item => item.id !== messageId));
    } catch {
      // the API client has shown the error
    }
  };

  return { pinned, loading, unpin };
};
