import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGetOrganizationChatsQuery } from '@/api/client-portal/client-portal-api';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import {
  IInboxProjectConversation,
  INewProjectCommentSocketPayload,
  IProjectCommentDeletedSocketPayload,
} from '@/types/home/inbox.types';
import { TempChatsType } from '@/pages/client-portal/chats/chat-container/chat-box/chat-box-wrapper';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { useAuthService } from '@/hooks/useAuth';
import { useAppSelector } from '@/hooks/useAppSelector';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { ITeamChat } from '@/types/home/team-chat.types';
import { InboxFlag, useInboxFlags } from './useInboxFlags';
import { useTeamChats } from './useTeamChats';

export type InboxCategory = 'project' | 'client' | 'direct' | 'group';

export type InboxConversation = TempChatsType & {
  category: InboxCategory;
  colorCode?: string;
  lastCommentId?: string;
  authorName?: string;
  avatarUrl?: string | null;
  /** The last message is the signed-in user's own. */
  isOwnLast?: boolean;
  /** Personal and group chats only. */
  teamChat?: ITeamChat;
  isFavorite?: boolean;
  isArchived?: boolean;
  /** Only notifies when the user is mentioned, and is left out of the unread count. */
  isMuted?: boolean;
};

/** A client's conversation id can change from day to day; the client stays the same. */
const flagKeyOf = (conversation: InboxConversation) =>
  (conversation.category === 'client' && conversation.clientId) || conversation.id;

const pinnedStorageKey = (userId?: string) => `worklenz.inbox.pinnedChats.${userId || 'anonymous'}`;

const loadPinnedIds = (userId?: string): string[] => {
  try {
    const raw = localStorage.getItem(pinnedStorageKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

const stripHtml = (html: string) => {
  const div = document.createElement('div');
  div.innerHTML = html;
  return (div.textContent || div.innerText || '').replace(/\s+/g, ' ').trim();
};

const toProjectConversation = (row: IInboxProjectConversation): InboxConversation => ({
  id: row.id,
  category: 'project',
  name: decodeHtmlEntities(row.name) || 'Untitled project',
  chats_data: [],
  status: (row.unread_count > 0 ? 'unread' : 'read') as 'read' | 'unread',
  lastMessage: row.last_preview || '',
  lastMessageTime: row.last_at || '',
  unreadCount: row.unread_count || 0,
  participants: [],
  colorCode: row.color_code,
  lastCommentId: row.last_comment_id,
  authorName: row.author_name,
});

/** The other person in a personal chat. */
export const getChatPeer = (chat: ITeamChat, userId?: string) =>
  chat.members.find(member => member.user_id !== userId);

const toTeamConversation = (chat: ITeamChat, userId?: string): InboxConversation => {
  const peer = chat.type === 'direct' ? getChatPeer(chat, userId) : undefined;
  return {
    id: chat.id,
    category: chat.type,
    name: chat.name || peer?.name || '?',
    chats_data: [],
    status: chat.unread_count > 0 ? 'unread' : 'read',
    lastMessage: chat.last_preview || '',
    lastMessageTime: chat.last_at || chat.created_at,
    unreadCount: chat.unread_count,
    participants: [],
    lastCommentId: chat.last_message_id || undefined,
    authorName: chat.type === 'group' ? chat.author_name || undefined : undefined,
    avatarUrl: peer ? peer.avatar_url : chat.image_url,
    isOwnLast: !!chat.author_id && chat.author_id === userId,
    teamChat: chat,
  };
};

/** The clients API has answered in a few shapes; all of them end up as rows of the list. */
export const toClientConversations = (apiChatsData: unknown): InboxConversation[] => {
  let chatsArray: any[] = [];
  if (Array.isArray(apiChatsData)) {
    chatsArray = apiChatsData;
  } else if (apiChatsData && typeof apiChatsData === 'object') {
    const data = apiChatsData as any;
    if (Array.isArray(data.chats)) chatsArray = data.chats;
    else if (Array.isArray(data.body)) chatsArray = data.body;
    else if (Array.isArray(data.data)) chatsArray = data.data;
  }

  return chatsArray.map((chat: any) => {
    let clientId = chat.clientId;
    if (!clientId && chat.id?.includes('-')) {
      const parts = chat.id.split('-');
      if (parts.length >= 4) {
        const dateStrTest = parts.slice(-3).join('-');
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateStrTest)) clientId = parts.slice(0, -3).join('-');
      }
    }
    return {
      id: chat.id || '',
      category: 'client' as const,
      name:
        decodeHtmlEntities(chat.clientName || chat.title || chat.participants?.join(', ')) ||
        'Unknown',
      chats_data: [],
      status: (chat.unreadCount > 0 ? 'unread' : 'read') as 'read' | 'unread',
      lastMessage: chat.lastMessage || '',
      lastMessageTime: chat.lastMessageTime || chat.lastMessageAt || '',
      unreadCount: chat.unreadCount || 0,
      participants: chat.participants || [],
      clientId: clientId || chat.clientId,
    };
  });
};

/**
 * A personal or project chat nobody has written in yet. It can be open, but it isn't listed until
 * its first message. New groups are listed right away, so their members can find them.
 */
const isEmptyChat = (conversation: InboxConversation) =>
  (conversation.category === 'direct' || conversation.category === 'project') &&
  !conversation.lastCommentId;

export const useInboxConversations = () => {
  const currentSession = useAuthService().getCurrentSession();
  const userId = currentSession?.id;
  const { socket } = useSocket();

  const [projectRows, setProjectRows] = useState<InboxConversation[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => loadPinnedIds(userId));

  const projectRowsRef = useRef(projectRows);
  projectRowsRef.current = projectRows;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const {
    chats,
    loading: loadingChats,
    upsertChat,
    removeChat,
    markRead: markChatRead,
  } = useTeamChats(userId, selectedIdRef);
  // Projects opened via "New chat" before they have any messages; the server
  // list only returns projects WITH messages, so keep these rows locally
  // until their first message lands.
  const draftIdsRef = useRef<Set<string>>(new Set());

  const {
    data: apiChatsData,
    isLoading: isLoadingChats,
    refetch: refetchClients,
  } = useGetOrganizationChatsQuery({}, { refetchOnMountOrArgChange: true });

  const fetchProjectConversations = useCallback(async () => {
    try {
      const res = await projectCommentsApiService.getInboxConversations();
      if (res.done) {
        const serverRows = (res.body || []).map(toProjectConversation);
        const serverIds = new Set(serverRows.map(r => r.id));
        draftIdsRef.current.forEach(id => {
          if (serverIds.has(id)) draftIdsRef.current.delete(id);
        });
        const drafts = projectRowsRef.current.filter(
          c => draftIdsRef.current.has(c.id) && !serverIds.has(c.id)
        );
        setProjectRows([...drafts, ...serverRows]);
      }
    } catch {
      // list keeps its previous state; a later socket event retriggers the fetch
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    void fetchProjectConversations();
  }, [fetchProjectConversations]);

  const markRead = useCallback((projectId: string) => {
    setProjectRows(prev =>
      prev.map(c =>
        c.id === projectId ? { ...c, unreadCount: 0, status: 'read' as const } : c
      )
    );
    projectCommentsApiService.markConversationRead(projectId).catch(() => {});
  }, []);

  const togglePin = useCallback(
    (conversationId: string) => {
      setPinnedIds(prev => {
        const next = prev.includes(conversationId)
          ? prev.filter(id => id !== conversationId)
          : [...prev, conversationId];
        try {
          localStorage.setItem(pinnedStorageKey(userId), JSON.stringify(next));
        } catch {
          // storage full/unavailable — pin still applies for this session
        }
        return next;
      });
    },
    [userId]
  );

  // Realtime: update list rows in place; refetch only when we can't patch.
  useEffect(() => {
    if (!socket) return;

    const onNewComment = (payload: INewProjectCommentSocketPayload | boolean) => {
      if (!payload || typeof payload !== 'object' || !payload.project_id) {
        void fetchProjectConversations();
        return;
      }
      const exists = projectRowsRef.current.some(c => c.id === payload.project_id);
      if (!exists) {
        // First message of a project we haven't listed yet
        void fetchProjectConversations();
        return;
      }
      const isOwn = payload.author_id === userId;
      const isOpen =
        selectedIdRef.current === payload.project_id && document.visibilityState === 'visible';
      setProjectRows(prev =>
        prev.map(c => {
          if (c.id !== payload.project_id) return c;
          const unreadCount = isOwn || isOpen ? c.unreadCount || 0 : (c.unreadCount || 0) + 1;
          return {
            ...c,
            lastMessage: payload.preview || c.lastMessage,
            lastMessageTime: payload.created_at || new Date().toISOString(),
            lastCommentId: payload.comment_id,
            authorName: payload.author_name || c.authorName,
            unreadCount,
            status: (unreadCount > 0 ? 'unread' : 'read') as 'read' | 'unread',
          };
        })
      );
      if (isOpen && !isOwn) {
        projectCommentsApiService.markConversationRead(payload.project_id).catch(() => {});
      }
    };

    const onCommentDeleted = (payload: IProjectCommentDeletedSocketPayload) => {
      if (!payload?.project_id) return;
      const conv = projectRowsRef.current.find(c => c.id === payload.project_id);
      // Only the preview depends on the deleted message
      if (conv && conv.lastCommentId === payload.comment_id) {
        void fetchProjectConversations();
      }
    };

    socket.on(SocketEvents.NEW_PROJECT_COMMENT_RECEIVED.toString(), onNewComment);
    socket.on(SocketEvents.PROJECT_COMMENT_DELETED.toString(), onCommentDeleted);
    return () => {
      socket.off(SocketEvents.NEW_PROJECT_COMMENT_RECEIVED.toString(), onNewComment);
      socket.off(SocketEvents.PROJECT_COMMENT_DELETED.toString(), onCommentDeleted);
    };
  }, [socket, userId, fetchProjectConversations]);

  // Keep the open conversation's preview in sync with the thread (covers the
  // sender's own messages — the server skips the author on socket emits).
  const updatesList = useAppSelector(state => (state as any).updatesReducer?.updatesList);
  const threadId = useAppSelector(state => state.updatesReducer?.threadId);
  useEffect(() => {
    const openId = threadId;
    if (!openId || !Array.isArray(updatesList) || updatesList.length === 0) return;
    const last = [...updatesList].reverse().find((c: any) => !c.is_deleted);
    if (!last) return;
    setProjectRows(prev =>
      prev.map(c =>
        c.id === openId
          ? {
              ...c,
              lastMessage: stripHtml(last.content || '') || c.lastMessage,
              lastMessageTime: last.created_at || c.lastMessageTime,
              lastCommentId: last.id || c.lastCommentId,
              authorName: last.created_by || c.authorName,
            }
          : c
      )
    );
  }, [updatesList, threadId]);

  const clientConversations = useMemo(() => toClientConversations(apiChatsData), [apiChatsData]);

  const sortAndFilter = useCallback(
    (list: InboxConversation[]) => {
      const q = search.trim().toLowerCase();
      const started = list.filter(c => !isEmptyChat(c));
      const filtered = q
        ? started.filter(
            c =>
              (c.name || '').toLowerCase().includes(q) ||
              (c.lastMessage || '').toLowerCase().includes(q)
          )
        : started;
      return [...filtered].sort((a, b) => {
        const aPinned = pinnedIds.includes(a.id) ? 1 : 0;
        const bPinned = pinnedIds.includes(b.id) ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        const aTime = a.lastMessageTime ? new Date(a.lastMessageTime).getTime() : 0;
        const bTime = b.lastMessageTime ? new Date(b.lastMessageTime).getTime() : 0;
        return bTime - aTime;
      });
    },
    [search, pinnedIds]
  );

  const teamConversations = useMemo(
    () => chats.map(chat => toTeamConversation(chat, userId)),
    [chats, userId]
  );
  // Not narrowed by the search box: the open conversation must stay open while searching.
  const { flags, toggleFlag } = useInboxFlags();
  const everyConversation = useMemo<InboxConversation[]>(
    () =>
      [...teamConversations, ...projectRows, ...clientConversations].map(conversation => {
        const flag = flags[flagKeyOf(conversation)];
        return flag
          ? { ...conversation, isFavorite: flag.is_favorite, isArchived: flag.is_archived, isMuted: flag.is_muted }
          : conversation;
      }),
    [teamConversations, projectRows, clientConversations, flags]
  );
  const toggleConversationFlag = useCallback(
    (conversation: InboxConversation, flag: InboxFlag) =>
      void toggleFlag(flagKeyOf(conversation), flag),
    [toggleFlag]
  );
  const allConversations = useMemo(
    () => sortAndFilter(everyConversation),
    [everyConversation, sortAndFilter]
  );

  const selectConversation = useCallback(
    (conversation: InboxConversation) => {
      setSelectedId(conversation.id);
      if (!conversation.unreadCount) return;
      if (conversation.category === 'project') markRead(conversation.id);
      else if (conversation.teamChat) markChatRead(conversation.id);
    },
    [markRead, markChatRead]
  );

  /** Puts a personal or group chat in the list and opens it. */
  const openTeamChat = useCallback(
    (chat: ITeamChat) => {
      upsertChat(chat);
      selectConversation(toTeamConversation(chat, userId));
    },
    [upsertChat, selectConversation, userId]
  );

  // "New chat": open a project conversation, creating a local draft row when
  // the project has no messages yet (one conversation per project — an
  // existing one is simply selected).
  const openProjectConversation = useCallback(
    (project: { id: string; name?: string; colorCode?: string }) => {
      const existing = projectRowsRef.current.find(c => c.id === project.id);
      if (existing) {
        selectConversation(existing);
        return;
      }
      draftIdsRef.current.add(project.id);
      const draft: InboxConversation = {
        id: project.id,
        category: 'project',
        name: decodeHtmlEntities(project.name) || 'Untitled project',
        chats_data: [],
        status: 'read',
        lastMessage: '',
        lastMessageTime: '',
        unreadCount: 0,
        participants: [],
        colorCode: project.colorCode,
      };
      setProjectRows(prev => [draft, ...prev]);
      setSelectedId(project.id);
    },
    [selectConversation]
  );

  return {
    // Unfiltered by the sidebar search box - for "already has a conversation"
    // lookups (e.g. in New Chat) that must not depend on what's typed there.
    allClientConversations: clientConversations,
    /** What the list shows before tabs: searched and sorted, archived chats included. */
    allConversations,
    everyConversation,
    toggleConversationFlag,
    loading: loadingProjects || isLoadingChats || loadingChats,
    search,
    setSearch,
    pinnedIds,
    togglePin,
    selectedId,
    setSelectedId,
    selectConversation,
    openProjectConversation,
    openTeamChat,
    updateTeamChat: upsertChat,
    removeTeamChat: removeChat,
    markRead,
    refetchProjects: fetchProjectConversations,
    refetchClients,
  };
};
