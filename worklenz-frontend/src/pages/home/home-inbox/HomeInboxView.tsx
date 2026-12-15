import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Button, Drawer, Flex, Typography, theme } from '@/shared/antd-imports';
import { LockOutlined } from '@ant-design/icons';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAuthService } from '@/hooks/useAuth';
import { canUseFeature } from '@/utils/subscription-utils';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import { useResponsive } from '@/hooks/useResponsive';
import { useInboxConversations, InboxConversation } from './hooks/useInboxConversations';
import ConversationList, { ConversationFilter } from './components/ConversationList';
import InboxThreadPanel from './components/InboxThreadPanel';
import PinnedMessagesPanel from './components/PinnedMessagesPanel';
import NewChatModal, { NewChatMode } from './components/NewChatModal';
import ClientPortalNewChatModal from '@/components/client-portal/NewChatModal';
import './inbox.css';

export type { InboxCategory, InboxConversation } from './hooks/useInboxConversations';

type InboxTab = 'all' | 'unread' | 'projects' | 'clients';

const HomeInboxView: React.FC = () => {
  const { t } = useTranslation('home-inbox');
  const { token } = theme.useToken();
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
  const [pinnedPanelOpen, setPinnedPanelOpen] = useState(false);
  const [startChatClient, setStartChatClient] = useState<{ id: string; name: string } | null>(null);

  // The pinned panel renders as a persistent third column on desktop and a
  // full-screen Drawer on mobile — closing it on breakpoint changes prevents
  // a panel left open on desktop from popping the Drawer open over the list
  // pane after resizing down to mobile width.
  useEffect(() => {
    setPinnedPanelOpen(false);
  }, [isDesktop]);

  const {
    projectConversations,
    clientConversations,
    allClientConversations,
    allConversations,
    projectBadge,
    clientBadge,
    loading,
    search,
    setSearch,
    pinnedIds,
    togglePin,
    selectedId,
    setSelectedId,
    selectConversation,
    openProjectConversation,
    refetchClients,
  } = useInboxConversations();

  // Deep link from a notification: /worklenz/home/inbox?project=<id>&comment=<id>
  const [searchParams, setSearchParams] = useSearchParams();
  const [highlightCommentId, setHighlightCommentId] = useState<string | null>(null);
  const targetProjectId = searchParams.get('project');
  const targetCommentId = searchParams.get('comment');

  useEffect(() => {
    if (!targetProjectId || loading) return;
    const conversation = projectConversations.find(c => c.id === targetProjectId);
    if (conversation) {
      selectConversation(conversation);
      if (!isDesktop) setMobileShowDetail(true);
    }
    setHighlightCommentId(targetCommentId);
    // Consume the params so a refresh or a later visit doesn't repeat the jump.
    setSearchParams({}, { replace: true });
  }, [
    targetProjectId,
    targetCommentId,
    loading,
    projectConversations,
    selectConversation,
    isDesktop,
    setSearchParams,
  ]);

  // On phones an open chat covers the whole screen, above the app header and
  // rail. It gets a history entry, so the system back button closes it.
  const isPhoneChat = isMobile && mobileShowDetail;
  const phoneChatRef = useRef<HTMLDivElement>(null);
  const ownsHistoryEntry = isPhoneChat && !targetProjectId; // after the deep link is consumed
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
  const effectiveClientConversations = hasBusinessAccess ? clientConversations : [];
  const effectiveAllConversations = hasBusinessAccess ? allConversations : projectConversations;
  const effectiveClientBadge = hasBusinessAccess ? clientBadge : 0;
  const isClientsTabLocked = activeTab === 'clients' && !hasBusinessAccess;

  const visibleConversations = useMemo(() => {
    if (activeTab === 'projects') return projectConversations;
    if (activeTab === 'clients') return effectiveClientConversations;
    if (activeTab === 'unread') return effectiveAllConversations.filter(c => (c.unreadCount || 0) > 0);
    return effectiveAllConversations;
  }, [activeTab, effectiveAllConversations, projectConversations, effectiveClientConversations]);

  const selected: InboxConversation | null =
    effectiveAllConversations.find(c => c.id === selectedId) ||
    (visibleConversations.length > 0 ? visibleConversations[0] : null);

  const showPinnedPanel = pinnedPanelOpen && selected?.category === 'project';

  // "New chat" browses whichever list matches the active tab; "All" defaults
  // to projects (its prior behavior) since it isn't a client-specific view.
  const newChatMode: NewChatMode = activeTab === 'clients' && hasBusinessAccess ? 'client' : 'project';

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
      badge: projectBadge + effectiveClientBadge,
    },
    { key: 'projects', label: t('tabs.projects', { defaultValue: 'Projects' }), badge: projectBadge },
    {
      key: 'clients',
      label: t('tabs.clients', { defaultValue: 'Clients' }),
      badge: effectiveClientBadge,
      locked: !hasBusinessAccess,
    },
  ];

  const inboxVars = {
    '--inbox-bg': token.colorBgLayout,
    '--inbox-panel': token.colorBgContainer,
    '--inbox-header': token.colorFillQuaternary,
    '--inbox-border': token.colorBorderSecondary,
    '--inbox-hover': token.colorFillTertiary,
    '--inbox-active': token.colorFillSecondary,
    '--inbox-text': token.colorText,
    '--inbox-text-secondary': token.colorTextSecondary,
    '--inbox-accent': token.colorPrimary,
    '--inbox-accent-bg': token.colorPrimaryBg,
  } as React.CSSProperties;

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
                <LockOutlined style={{ fontSize: 32, color: '#bfbfbf' }} />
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
                selected={selected}
                highlightCommentId={highlightCommentId}
                pinnedPanelOpen={showPinnedPanel}
                onTogglePinnedPanel={() => setPinnedPanelOpen(open => !open)}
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
                <LockOutlined style={{ fontSize: 20, color: '#bfbfbf' }} />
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
                showCategoryTag={activeTab === 'all' || activeTab === 'unread'}
                onFilterChange={tab => {
                  setActiveTab(tab);
                  if (!isDesktop) setMobileShowDetail(false);
                }}
                onSearchChange={setSearch}
                onSelect={conversation => {
                  selectConversation(conversation);
                  if (!isDesktop) setMobileShowDetail(true);
                }}
                onTogglePin={togglePin}
                onNewChat={() => setNewChatOpen(true)}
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

        {/* Pinned messages — a persistent third column on desktop; on mobile
            (no room for a third pane) it becomes a full-screen overlay instead. */}
        {showPinnedPanel && selected && isDesktop && (
          <PinnedMessagesPanel projectId={selected.id} onClose={() => setPinnedPanelOpen(false)} />
        )}

      {!isDesktop && (
        <Drawer
          open={showPinnedPanel && !!selected}
          placement="right"
          width="100%"
          closable={false}
          styles={{ body: { padding: 0 } }}
          onClose={() => setPinnedPanelOpen(false)}
        >
          {selected && (
            <PinnedMessagesPanel projectId={selected.id} onClose={() => setPinnedPanelOpen(false)} />
          )}
        </Drawer>
      )}

      <NewChatModal
        open={newChatOpen}
        mode={newChatMode}
        existingConversationIds={projectConversations.map(c => c.id)}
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
