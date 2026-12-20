import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Button, Drawer, Flex, Typography } from '@/shared/antd-imports';
import { Archive, CheckCheck, Lock, Star } from 'lucide-react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAuthService } from '@/hooks/useAuth';
import { canUseFeature } from '@/utils/subscription-utils';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import { useResponsive } from '@/hooks/useResponsive';
import { useHideMobileNav } from '@/components/mobile-nav/mobileNavVisibility';
import {
  useInboxConversations,
  InboxCategory,
  InboxConversation,
} from './hooks/useInboxConversations';
import { useChatActions } from './hooks/useChatActions';
import { clearUpdates } from '@/features/projects/singleProject/updates/updatesSlice';
import ConversationList, { ConversationFilter } from './components/ConversationList';
import InboxThreadPanel from './components/InboxThreadPanel';
import PinnedMessagesPanel from './components/PinnedMessagesPanel';
import ChatSearchPanel from './components/ChatSearchPanel';
import GroupInfoDrawer from './components/GroupInfoDrawer';
import { useInboxVars } from './hooks/useInboxVars';
import { useShareInboxUnread } from './hooks/useInboxUnread';
import { ITeamChat } from '@/types/home/team-chat.types';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import NewChatModal, { NewChatMode } from './components/NewChatModal';
import ClientPortalNewChatModal from '@/components/client-portal/NewChatModal';
import './inbox.css';

export type { InboxCategory, InboxConversation } from './hooks/useInboxConversations';

type InboxTab = 'all' | 'unread' | 'favorites' | 'personal' | 'groups' | 'projects' | 'clients';

const TAB_CATEGORIES: Partial<Record<InboxTab, InboxCategory>> = {
  personal: 'direct',
  groups: 'group',
  projects: 'project',
  clients: 'client',
};

const NEW_CHAT_MODES: Partial<Record<InboxTab, NewChatMode>> = {
  groups: 'group',
  projects: 'project',
  clients: 'client',
};

const HomeInboxView: React.FC = () => {
  const { t } = useTranslation('home-inbox');
  const inboxVars = useInboxVars();
  const dispatch = useAppDispatch();
  const { isDesktop, isMobile } = useResponsive();
  // Below desktop this is a master-detail view — the list and thread can't
  // both fit, so only one pane shows at a time (mirrors Slack/Gmail mobile).
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const authService = useAuthService();
  const currentSession = useMemo(() => authService.getCurrentSession(), [authService]);
  const hasBusinessAccess = canUseFeature(currentSession, 'client_portal_chats');
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');
  const [activeTab, setActiveTab] = useState<InboxTab>('all');
  const [newChatOpen, setNewChatOpen] = useState(false);
  /** Picked on the welcome screen; otherwise the tab decides. */
  const [startMode, setStartMode] = useState<NewChatMode | null>(null);
  const [isArchivedView, setIsArchivedView] = useState(false);
  const [sidePanel, setSidePanel] = useState<'pinned' | 'search' | null>(null);
  const [jumpToId, setJumpToId] = useState<string | null>(null);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [startChatClient, setStartChatClient] = useState<{ id: string; name: string } | null>(null);

  // The side panel (pinned messages, search) renders as a persistent third column on desktop and a
  // full-screen Drawer on mobile — closing it on breakpoint changes prevents
  // a panel left open on desktop from popping the Drawer open over the list
  // pane after resizing down to mobile width.
  useEffect(() => {
    setSidePanel(null);
  }, [isDesktop]);

  const {
    allClientConversations,
    allConversations,
    everyConversation,
    toggleConversationFlag,
    loading,
    search,
    setSearch,
    pinnedIds,
    togglePin,
    selectedId,
    setSelectedId,
    selectConversation,
    openProjectConversation,
    openTeamChat,
    updateTeamChat,
    removeTeamChat,
    refetchClients,
  } = useInboxConversations();

  // Deep link from a notification: /worklenz/home/inbox?project=<id>&comment=<id>,
  // or ?chat=<id>&comment=<id> for a personal or group chat.
  const [searchParams, setSearchParams] = useSearchParams();
  const [highlightCommentId, setHighlightCommentId] = useState<string | null>(null);
  const targetId = searchParams.get('chat') || searchParams.get('project');
  const targetCommentId = searchParams.get('comment');

  useEffect(() => {
    if (!targetId || loading) return;
    const conversation = everyConversation.find(
      c => c.id === targetId && c.category !== 'client'
    );
    if (conversation) {
      selectConversation(conversation);
      if (!isDesktop) setMobileShowDetail(true);
    }
    setHighlightCommentId(targetCommentId);
    // Consume the params so a refresh or a later visit doesn't repeat the jump.
    setSearchParams({}, { replace: true });
  }, [
    targetId,
    targetCommentId,
    loading,
    everyConversation,
    selectConversation,
    isDesktop,
    setSearchParams,
  ]);

  // On phones an open chat covers the whole screen, above the app header and
  // rail. It gets a history entry, so the system back button closes it.
  const isPhoneChat = isMobile && mobileShowDetail;
  useHideMobileNav(isPhoneChat);
  const phoneChatRef = useRef<HTMLDivElement>(null);
  const ownsHistoryEntry = isPhoneChat && !targetId; // after the deep link is consumed
  useEffect(() => {
    if (!ownsHistoryEntry) return;
    window.history.pushState({ ...window.history.state, inboxChat: true }, '');
    const onPopState = () => setMobileShowDetail(false);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [ownsHistoryEntry]);

  const closeMobileChat = () => {
    if (window.history.state?.inboxChat) window.history.back();
    else setMobileShowDetail(false);
  };

  // Fit the visible area, so the composer stays above the on-screen keyboard.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!isPhoneChat || !viewport) return;
    const fit = () => {
      const pane = phoneChatRef.current;
      if (!pane || viewport.scale > 1.01) return; // pinch-zoomed: leave it
      pane.style.height = `${viewport.height}px`;
      pane.style.top = `${viewport.offsetTop}px`;
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
  }, [isPhoneChat]);

  // Client chat is a Business-plan feature — keep it out of every list (not
  // just the "Clients" tab) so a gated user can't reach it via "All" either.
  const canOpen = (c: InboxConversation) => hasBusinessAccess || c.category !== 'client';
  const isClientsTabLocked = activeTab === 'clients' && !hasBusinessAccess && !isArchivedView;

  // Archived chats only show in their own list, or when searching all chats.
  const openable = everyConversation.filter(canOpen);
  const archived = openable.filter(c => c.isArchived);
  const countUnread = (category?: InboxCategory) =>
    openable.reduce(
      (sum, c) =>
        sum + (!c.isArchived && !c.isMuted && (!category || c.category === category) ? c.unreadCount || 0 : 0),
      0
    );
  useShareInboxUnread(countUnread(), !loading);
  const visibleConversations = allConversations.filter(c => {
    if (!canOpen(c)) return false;
    if (isArchivedView) return c.isArchived;
    if (c.isArchived && !(search.trim() && activeTab === 'all')) return false;
    if (activeTab === 'unread') return (c.unreadCount || 0) > 0;
    if (activeTab === 'favorites') return c.isFavorite;
    return activeTab === 'all' || c.category === TAB_CATEGORIES[activeTab];
  });

  const chosen = everyConversation.find(
    c => c.id === selectedId && (hasBusinessAccess || c.category !== 'client')
  );
  const selected: InboxConversation | null = chosen || null;

  // The open chat is gone (deleted, left, or removed from the group). Forget it, so it doesn't open
  // by itself if it comes back; desktop falls back to the welcome screen, phones to the list.
  const lastOpenIdRef = useRef<string | null>(null);
  const chosenId = chosen?.id;
  useEffect(() => {
    if (chosenId) {
      lastOpenIdRef.current = chosenId;
      return;
    }
    if (loading || targetId) return;
    if (selectedId && selectedId === lastOpenIdRef.current) setSelectedId(null);
    if (!isDesktop && mobileShowDetail) {
      if (window.history.state?.inboxChat) window.history.back(); // closes it, see above
      else setMobileShowDetail(false);
    }
  }, [loading, chosenId, selectedId, setSelectedId, targetId, isDesktop, mobileShowDetail]);

  const groupChat = selected?.teamChat?.type === 'group' ? selected.teamChat : null;
  const groupChatId = groupChat?.id;
  useEffect(() => {
    setGroupInfoOpen(false);
  }, [groupChatId]);

  // A search belongs to the chat it was typed in.
  const openChatId = selected?.id;
  useEffect(() => {
    setSidePanel(panel => (panel === 'search' ? null : panel));
    setJumpToId(null);
  }, [openChatId]);

  const openPanel = selected && selected.category !== 'client' ? sidePanel : null;
  const panelProps = selected && {
    threadId: selected.id,
    kind: selected.teamChat ? ('chat' as const) : ('project' as const),
    onOpenMessage: (messageId: string) => {
      setJumpToId(messageId);
      if (!isDesktop) setSidePanel(null); // it covers the thread
    },
    onClose: () => setSidePanel(null),
  };
  const sidePanelNode =
    openPanel === 'pinned' && panelProps ? (
      <PinnedMessagesPanel key={panelProps.threadId} {...panelProps} />
    ) : openPanel === 'search' && panelProps ? (
      <ChatSearchPanel key={panelProps.threadId} {...panelProps} />
    ) : null;

  const handleChatGone = (chatId: string) => {
    setGroupInfoOpen(false);
    if (chatId === openChatId) dispatch(clearUpdates()); // or reopening it would flash old messages
    removeTeamChat(chatId);
  };
  const { getMenuItems, leaveGroup, deleteChat, modalHolder } = useChatActions({
    userId: currentSession?.id,
    pinnedIds,
    onTogglePin: togglePin,
    onToggleFlag: toggleConversationFlag,
    onGone: handleChatGone,
  });
  const clearJump = useCallback(() => setJumpToId(null), []);

  // "New chat" opens on whatever the active tab lists; otherwise on people.
  const newChatMode: NewChatMode = startMode || NEW_CHAT_MODES[activeTab] || 'people';
  const openNewChat = (mode: NewChatMode | null = null) => {
    setStartMode(mode);
    setNewChatOpen(true);
  };

  useEffect(() => {
    if (isClientsTabLocked && isAppSumoUser) {
      trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN, { feature: 'client_chat_inbox' });
    }
  }, [isClientsTabLocked, isAppSumoUser, trackAppSumoEvent]);

  const handleClientChatUpgradeClick = () => {
    if (isAppSumoUser) {
      trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, { feature: 'client_chat_inbox' });
    }
    dispatch(toggleUpgradeModal());
  };

  const handleOpenTeamChat = (chat: ITeamChat) => {
    setNewChatOpen(false);
    setGroupInfoOpen(false);
    setIsArchivedView(false);
    if (activeTab !== 'all') setActiveTab(chat.type === 'group' ? 'groups' : 'personal');
    openTeamChat(chat);
    if (!isDesktop) setMobileShowDetail(true);
  };

  const handleMessageMember = async (memberId: string) => {
    try {
      const res = await teamChatsApiService.openDirect(memberId);
      if (!res.done || !res.body) throw new Error(res.message || '');
      handleOpenTeamChat(res.body);
    } catch {
      // the API client has shown the error
    }
  };

  // A mention clicked outside the inbox: /worklenz/home/inbox?person=<user id>
  const targetPersonId = searchParams.get('person');
  useEffect(() => {
    if (!targetPersonId || loading) return;
    setSearchParams({}, { replace: true });
    void handleMessageMember(targetPersonId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per link
  }, [targetPersonId, loading]);

  const handleNewChatSelectProject = (project: { id: string; name?: string; colorCode?: string }) => {
    setNewChatOpen(false);
    setActiveTab('projects');
    openProjectConversation(project);
    if (!isDesktop) setMobileShowDetail(true);
  };

  const handleSelectClientConversation = (conversation: InboxConversation) => {
    setNewChatOpen(false);
    setActiveTab('clients');
    selectConversation(conversation);
    if (!isDesktop) setMobileShowDetail(true);
  };

  const handleStartClientChat = (client: { id: string; name: string }) => {
    setNewChatOpen(false);
    setStartChatClient(client);
  };

  const handleClientChatCreated = async (chatId: string) => {
    setStartChatClient(null);
    setActiveTab('clients');
    // Wait for the new chat to actually land in the list before selecting it
    // — invalidateTags alone only schedules a refetch, so selecting/showing
    // the detail pane immediately after it can briefly show the wrong (or no)
    // conversation while the fetch is still in flight.
    await refetchClients();
    setSelectedId(chatId);
    if (!isDesktop) setMobileShowDetail(true);
  };

  const tabs: ConversationFilter<InboxTab>[] = [
    { key: 'all', label: t('tabs.all', { defaultValue: 'All' }), badge: 0 },
    {
      key: 'unread',
      label: t('tabs.unread', { defaultValue: 'Unread' }),
      badge: countUnread(),
    },
    { key: 'favorites', label: t('tabs.favorites', { defaultValue: 'Favorites' }), badge: 0 },
    {
      key: 'personal',
      label: t('tabs.personal', { defaultValue: 'Personal' }),
      badge: countUnread('direct'),
    },
    {
      key: 'groups',
      label: t('tabs.groups', { defaultValue: 'Groups' }),
      badge: countUnread('group'),
    },
    {
      key: 'projects',
      label: t('tabs.projects', { defaultValue: 'Projects' }),
      badge: countUnread('project'),
    },
    {
      key: 'clients',
      label: t('tabs.clients', { defaultValue: 'Clients' }),
      badge: countUnread('client'),
      locked: !hasBusinessAccess,
    },
  ];

  const emptyNote = isArchivedView
    ? { icon: <Archive />, text: t('noArchivedChats', { defaultValue: 'No archived chats' }) }
    : activeTab === 'favorites'
      ? {
          icon: <Star />,
          text: t('noFavorites', { defaultValue: 'Add chats to your favorites from their menu.' }),
        }
      : activeTab === 'unread'
        ? { icon: <CheckCheck />, text: t('noUnread', { defaultValue: 'No unread messages' }) }
        : undefined;

  const chatPane = (
          <div className="wl-inbox__main">
            {isClientsTabLocked ? (
              <Flex
                vertical
                align="center"
                justify="center"
                gap={12}
                style={{ flex: 1, padding: 32, textAlign: 'center' }}
              >
                <Lock size={32} style={{ color: '#bfbfbf' }} />
                <Typography.Text strong style={{ fontSize: 16 }}>
                  {t('clientChatLockedTitle', { defaultValue: 'Client Chat Locked' })}
                </Typography.Text>
                <Typography.Text type="secondary" style={{ maxWidth: 360 }}>
                  {t('clientChatLockedBody', {
                    defaultValue:
                      'Chat with your clients directly from the Inbox is available on the Business plan.',
                  })}
                </Typography.Text>
                <Button type="primary" onClick={handleClientChatUpgradeClick}>
                  {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
                </Button>
              </Flex>
            ) : (
              <InboxThreadPanel
                userName={currentSession?.name}
                onStartChat={openNewChat}
                isOpening={!!targetId || !!targetPersonId}
                selected={selected}
                userId={currentSession?.id}
                highlightCommentId={highlightCommentId}
                jumpToId={jumpToId}
                onJumped={clearJump}
                onOpenMessage={setJumpToId}
                openPanel={openPanel}
                onTogglePanel={panel => setSidePanel(open => (open === panel ? null : panel))}
                getMenuItems={getMenuItems}
                onOpenGroupInfo={() => setGroupInfoOpen(true)}
                onOpenPerson={memberId => void handleMessageMember(memberId)}
                onBack={!isDesktop ? closeMobileChat : undefined}
              />
            )}
          </div>
  );

  return (
    <div className="wl-inbox" style={inboxVars}>
        {/* Sidebar — on mobile this pane and the chat panel below are mutually
            exclusive (mobileShowDetail), since a 320px list + thread can't
            both fit a phone width; only one shows at a time. */}
        {(isDesktop || !mobileShowDetail) && (
          <div className={`wl-inbox__sidebar${isDesktop ? '' : ' wl-inbox__sidebar--full'}`}>
            {isClientsTabLocked ? (
              <Flex
                vertical
                align="center"
                justify="center"
                gap={8}
                style={{ flex: 1, padding: 24, textAlign: 'center' }}
              >
                <Lock size={20} style={{ color: '#bfbfbf' }} />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('clientChatLockedBody', {
                    defaultValue:
                      'Chat with your clients directly from the Inbox is available on the Business plan.',
                  })}
                </Typography.Text>
              </Flex>
            ) : (
              <ConversationList
                conversations={visibleConversations}
                selectedId={selected?.id || null}
                pinnedIds={pinnedIds}
                loading={loading}
                search={search}
                filters={tabs}
                activeFilter={activeTab}
                showCategoryTag={isArchivedView || ['all', 'unread', 'favorites'].includes(activeTab)}
                archivedCount={activeTab === 'all' ? archived.length : 0}
                archivedUnread={archived.reduce((sum, c) => sum + (c.unreadCount || 0), 0)}
                isArchivedView={isArchivedView}
                onToggleArchivedView={() => setIsArchivedView(open => !open)}
                emptyNote={emptyNote}
                onFilterChange={tab => {
                  setActiveTab(tab);
                  if (!isDesktop) setMobileShowDetail(false);
                }}
                onSearchChange={setSearch}
                onSelect={conversation => {
                  selectConversation(conversation);
                  if (!isDesktop) setMobileShowDetail(true);
                }}
                getMenuItems={getMenuItems}
                onNewChat={() => openNewChat()}
              />
            )}
          </div>
        )}

        {/* Main chat panel */}
        {isPhoneChat
          ? createPortal(
              <div ref={phoneChatRef} className="wl-inbox wl-inbox--phone-chat" style={inboxVars}>
                {chatPane}
              </div>,
              document.body
            )
          : (isDesktop || mobileShowDetail) && chatPane}

        {/* Pinned messages or search — a persistent third column on desktop; on mobile
            (no room for a third pane) it becomes a full-screen overlay instead. */}
        {isDesktop && sidePanelNode}

      {!isDesktop && (
        <Drawer
          open={!!sidePanelNode}
          placement="right"
          width="100%"
          closable={false}
          styles={{ body: { padding: 0 } }}
          onClose={() => setSidePanel(null)}
        >
          {sidePanelNode}
        </Drawer>
      )}

      {groupChat && (
        <GroupInfoDrawer
          open={groupInfoOpen}
          chat={groupChat}
          userId={currentSession?.id}
          isFavorite={!!selected?.isFavorite}
          onToggleFavorite={() => selected && toggleConversationFlag(selected, 'is_favorite')}
          onSearch={() => {
            setGroupInfoOpen(false);
            setSidePanel('search');
          }}
          onChanged={updateTeamChat}
          onLeave={() => leaveGroup(groupChat)}
          onDelete={() => deleteChat(groupChat)}
          onMessageMember={memberId => void handleMessageMember(memberId)}
          onClose={() => setGroupInfoOpen(false)}
        />
      )}

      {modalHolder}

      <NewChatModal
        open={newChatOpen}
        initialMode={newChatMode}
        canChatWithClients={hasBusinessAccess}
        onOpenTeamChat={handleOpenTeamChat}
        existingConversationIds={everyConversation
          .filter(c => c.category === 'project' && c.lastCommentId)
          .map(c => c.id)}
        clientConversations={allClientConversations}
        onSelectProject={handleNewChatSelectProject}
        onSelectClientConversation={handleSelectClientConversation}
        onStartClientChat={handleStartClientChat}
        onClose={() => setNewChatOpen(false)}
      />

      {startChatClient && (
        <ClientPortalNewChatModal
          open={!!startChatClient}
          clientId={startChatClient.id}
          onClose={() => setStartChatClient(null)}
          onSuccess={handleClientChatCreated}
        />
      )}
    </div>
  );
};

export default HomeInboxView;
