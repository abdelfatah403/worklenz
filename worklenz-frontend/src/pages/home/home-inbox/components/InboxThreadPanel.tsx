import React from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@/shared/antd-imports';
import {
  ArrowLeftOutlined,
  MessageOutlined,
  PushpinFilled,
  PushpinOutlined,
} from '@ant-design/icons';
import ChatBox from '@/pages/client-portal/chats/chat-container/chat-box/chat-box';
import ProjectViewUpdates from '@/pages/projects/project-view-1/updates/project-view-updates';
import { InboxConversation } from '../hooks/useInboxConversations';
import { ConversationAvatar } from './ConversationListItem';
import { ChatParticipantsButton } from './ChatParticipantsButton';

interface InboxThreadPanelProps {
  selected: InboxConversation | null;
  /** Message to scroll to and flash once the thread has loaded (notification deep link). */
  highlightCommentId?: string | null;
  pinnedPanelOpen: boolean;
  onTogglePinnedPanel: () => void;
  /** Mobile only — when provided, a back button returns to the conversation list. */
  onBack?: () => void;
}

const InboxThreadPanel: React.FC<InboxThreadPanelProps> = ({
  selected,
  highlightCommentId,
  pinnedPanelOpen,
  onTogglePinnedPanel,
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
      <ArrowLeftOutlined />
    </button>
  );

  if (!selected) {
    return (
      <div className="wl-chat">
        {onBack && <div className="wl-chat__header">{backButton}</div>}
        <div className="wl-chat__empty">
          <MessageOutlined style={{ fontSize: 56, opacity: 0.25 }} />
          <Typography.Text strong style={{ fontSize: 20, opacity: 0.75 }}>
            {t('title', { defaultValue: 'Inbox' })}
          </Typography.Text>
          <Typography.Text type="secondary">
            {t('selectConversation', { defaultValue: 'Select a conversation to view messages' })}
          </Typography.Text>
        </div>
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

  const pinnedLabel = t('pinnedMessages', { defaultValue: 'Pinned messages' });

  return (
    <div className="wl-chat">
      <div className="wl-chat__header">
        {backButton}
        <ConversationAvatar conversation={selected} size={40} />
        <div className="wl-chat__header-body">
          <div className="wl-chat__name">{selected.name}</div>
          <div className="wl-chat__subtitle">
            {t('projectChat', { defaultValue: 'Project chat' })}
          </div>
        </div>
        <ChatParticipantsButton projectId={selected.id} />
        <button
          type="button"
          className={`wl-chat__icon-btn${pinnedPanelOpen ? ' wl-chat__icon-btn--active' : ''}`}
          onClick={onTogglePinnedPanel}
          aria-label={pinnedLabel}
          title={pinnedLabel}
        >
          {pinnedPanelOpen ? <PushpinFilled /> : <PushpinOutlined />}
        </button>
      </div>
      <div className="wl-chat__thread">
        <ProjectViewUpdates
          key={selected.id}
          projectId={selected.id}
          highlightCommentId={highlightCommentId}
          fullHeight
        />
      </div>
    </div>
  );
};

export default InboxThreadPanel;
