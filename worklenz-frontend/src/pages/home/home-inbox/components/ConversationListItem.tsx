import React from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { formatDate } from '@/utils/dateUtils';
import { PushpinFilled, PushpinOutlined } from '@ant-design/icons';
import { InboxConversation } from '../hooks/useInboxConversations';
import { AvatarNamesMap } from '@/shared/constants';

export const formatTime = (
  timeString?: string,
  yesterdayLabel = 'Yesterday',
  language?: string
) => {
  if (!timeString) return '';
  const date = dayjs(timeString);
  if (!date.isValid()) return '';
  const now = dayjs();
  if (date.isSame(now, 'day')) return date.format('HH:mm');
  if (date.isSame(now.subtract(1, 'day'), 'day')) return yesterdayLabel;
  if (date.isAfter(now.subtract(6, 'day'), 'day')) return formatDate(date, 'ddd', language);
  return formatDate(date, 'DD/MM/YYYY', language);
};

/** Round avatar: the project's colour, or a name-derived colour for client chats. */
export const ConversationAvatar: React.FC<{
  conversation: Pick<InboxConversation, 'name' | 'colorCode' | 'category'>;
  size?: number;
}> = ({ conversation, size = 48 }) => {
  const initial = (conversation.name || '').trim().charAt(0).toUpperCase();
  const background =
    conversation.category === 'project'
      ? conversation.colorCode || '#1677ff'
      : AvatarNamesMap[initial] || '#8c8c8c';
  return (
    <span
      className="wl-conv__avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background }}
      aria-hidden
    >
      {initial}
    </span>
  );
};

interface ConversationListItemProps {
  conversation: InboxConversation;
  isActive: boolean;
  isPinned: boolean;
  showCategoryTag?: boolean;
  onClick: () => void;
  onTogglePin: () => void;
}

const ConversationListItem: React.FC<ConversationListItemProps> = ({
  conversation,
  isActive,
  isPinned,
  showCategoryTag,
  onClick,
  onTogglePin,
}) => {
  const { t, i18n } = useTranslation('home-inbox');
  const unread = !!conversation.unreadCount;
  const author = conversation.category === 'project' ? conversation.authorName : undefined;
  const preview =
    conversation.lastMessage ||
    (conversation.category === 'project'
      ? t('noUpdatesYet', { defaultValue: 'No updates yet' })
      : t('noMessagesYet', { defaultValue: 'No messages yet' }));

  return (
    <div
      className={['wl-conv', isActive ? 'wl-conv--active' : '', unread ? 'wl-conv--unread' : '']
        .filter(Boolean)
        .join(' ')}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <ConversationAvatar conversation={conversation} />
      <div className="wl-conv__body">
        <div className="wl-conv__top">
          <span className="wl-conv__name">{conversation.name}</span>
          <span className="wl-conv__time">
            {formatTime(
              conversation.lastMessageTime,
              t('yesterday', { defaultValue: 'Yesterday' }),
              i18n.language
            )}
          </span>
        </div>
        <div className="wl-conv__bottom">
          <span className="wl-conv__preview">
            {author && conversation.lastMessage && (
              <span className="wl-conv__author">{author}:</span>
            )}
            <span>{preview}</span>
          </span>
          <span className="wl-conv__badges">
            {showCategoryTag && (
              <span className="wl-conv__tag">
                {conversation.category === 'project'
                  ? t('categoryProject', { defaultValue: 'Project' })
                  : t('categoryClient', { defaultValue: 'Client' })}
              </span>
            )}
            <button
              type="button"
              className={`wl-conv__pin${isPinned ? ' wl-conv__pin--pinned' : ''}`}
              onClick={e => {
                e.stopPropagation();
                onTogglePin();
              }}
              aria-label={
                isPinned
                  ? t('unpinChat', { defaultValue: 'Unpin chat' })
                  : t('pinChat', { defaultValue: 'Pin chat' })
              }
              title={
                isPinned
                  ? t('unpinChat', { defaultValue: 'Unpin chat' })
                  : t('pinChat', { defaultValue: 'Pin chat' })
              }
            >
              {isPinned ? <PushpinFilled /> : <PushpinOutlined />}
            </button>
            {unread && <span className="wl-conv__unread">{conversation.unreadCount}</span>}
          </span>
        </div>
      </div>
    </div>
  );
};

export default ConversationListItem;
