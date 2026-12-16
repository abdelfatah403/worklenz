import React from 'react';
import { useTranslation } from 'react-i18next';
import { Dropdown } from '@/shared/antd-imports';
import { ArrowLeft, EllipsisVertical, Info, Search } from 'lucide-react';
import ChatBox from '@/pages/client-portal/chats/chat-container/chat-box/chat-box';
import ProjectViewUpdates from '@/pages/projects/project-view-1/updates/project-view-updates';
import { getChatPeer, InboxConversation } from '../hooks/useInboxConversations';
import type { ChatMenuItems } from '../hooks/useChatActions';
import { ConversationAvatar } from './ConversationListItem';
import { ChatParticipantsButton } from './ChatParticipantsButton';
import InboxWelcome from './InboxWelcome';
import type { NewChatMode } from './NewChatModal';
import PinnedMessagesBar from './PinnedMessagesBar';
import { toTwoPartName } from '@/utils/two-part-name';

interface InboxThreadPanelProps {
  selected: InboxConversation | null;
  userId?: string;
  /** Message to scroll to and flash once the thread has loaded (notification deep link). */
  highlightCommentId?: string | null;
  /** Message picked in the search panel. */
  jumpToId: string | null;
  onJumped: () => void;
  onOpenMessage: (messageId: string) => void;
  /** For the welcome screen, shown while no chat is open. */
  userName?: string;
  onStartChat: (mode: NewChatMode) => void;
  /** A link is about to open a chat: don't flash the welcome screen. */
  isOpening: boolean;
  openPanel: 'pinned' | 'search' | null;
  onTogglePanel: (panel: 'pinned' | 'search') => void;
  getMenuItems: (conversation: InboxConversation) => ChatMenuItems;
  onOpenGroupInfo: () => void;
  onOpenPerson: (userId: string) => void;
  /** Mobile only — when provided, a back button returns to the conversation list. */
  onBack?: () => void;
}

const InboxThreadPanel: React.FC<InboxThreadPanelProps> = ({
  selected,
  userId,
  highlightCommentId,
  jumpToId,
  onJumped,
  onOpenMessage,
  userName,
  onStartChat,
  isOpening,
  openPanel,
  onTogglePanel,
  getMenuItems,
  onOpenGroupInfo,
  onOpenPerson,
  onBack,
}) => {
  const { t } = useTranslation('home-inbox');

  const backButton = onBack && (
    <button
      type="button"
      className="wl-chat__icon-btn"
      onClick={onBack}
      aria-label={t('back', { defaultValue: 'Back' })}
    >
      <ArrowLeft size={18} />
    </button>
  );

  if (!selected) {
    return (
      <div className="wl-chat">
        {onBack && <div className="wl-chat__header">{backButton}</div>}
        {!isOpening && <InboxWelcome userName={userName} onStart={onStartChat} />}
      </div>
    );
  }

  if (selected.category === 'client') {
    return (
      <div className="wl-chat">
        <ChatBox openedChat={selected} onBack={onBack} />
      </div>
    );
  }

  const { teamChat } = selected;
  const isGroup = teamChat?.type === 'group';
  const getSubtitle = () => {
    if (!teamChat) return t('projectChat', { defaultValue: 'Project chat' });
    if (isGroup) {
      return teamChat.members
        .map(member =>
          member.user_id === userId ? t('you', { defaultValue: 'You' }) : toTwoPartName(member.name)
        )
        .join(', ');
    }
    const peer = getChatPeer(teamChat, userId);
    if (peer && !peer.is_active) {
      return t('noLongerInTeam', { defaultValue: 'No longer in the team' });
    }
    return peer?.job_title || t('personalChat', { defaultValue: 'Personal chat' });
  };
  const title = (
    <>
      <ConversationAvatar conversation={selected} size={40} />
      <div className="wl-chat__header-body">
        <div className="wl-chat__name">{selected.name}</div>
        <div className="wl-chat__subtitle">{getSubtitle()}</div>
      </div>
    </>
  );
  const groupInfoLabel = t('groupInfo', { defaultValue: 'Group info' });
  const searchLabel = t('searchMessages', { defaultValue: 'Search messages' });
  const menuLabel = t('chatMenu', { defaultValue: 'Chat options' });
  const menuItems: ChatMenuItems = [
    ...(isGroup
      ? [
          {
            key: 'info',
            icon: <Info size={16} />,
            label: groupInfoLabel,
            onClick: onOpenGroupInfo,
          },
        ]
      : []),
    ...getMenuItems(selected),
  ];

  return (
    <div className="wl-chat">
      <div className="wl-chat__header">
        {backButton}
        {isGroup ? (
          <button type="button" className="wl-chat__header-btn" onClick={onOpenGroupInfo}>
            {title}
          </button>
        ) : (
          title
        )}
        {!teamChat && <ChatParticipantsButton projectId={selected.id} />}
        <button
          type="button"
          className={`wl-chat__icon-btn${openPanel === 'search' ? ' wl-chat__icon-btn--active' : ''}`}
          onClick={() => onTogglePanel('search')}
          aria-label={searchLabel}
          title={searchLabel}
        >
          <Search size={18} />
        </button>
        <Dropdown menu={{ items: menuItems }} trigger={['click']} placement="bottomRight">
          <button
            type="button"
            className="wl-chat__icon-btn"
            aria-label={menuLabel}
            title={menuLabel}
          >
            <EllipsisVertical size={18} />
          </button>
        </Dropdown>
      </div>
      <PinnedMessagesBar
        key={`pinned-${selected.id}`}
        threadId={selected.id}
        kind={teamChat ? 'chat' : 'project'}
        onOpenMessage={onOpenMessage}
        isListOpen={openPanel === 'pinned'}
        onToggleList={() => onTogglePanel('pinned')}
      />
      <div className="wl-chat__thread">
        <ProjectViewUpdates
          key={selected.id}
          projectId={teamChat ? undefined : selected.id}
          chat={teamChat}
          onOpenPerson={onOpenPerson}
          highlightCommentId={highlightCommentId}
          jumpToId={jumpToId}
          onJumped={onJumped}
          fullHeight
        />
      </div>
    </div>
  );
};

export default InboxThreadPanel;
