import React from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { formatDate } from '@/utils/dateUtils';
import { Dropdown } from '@/shared/antd-imports';
import { BellOff, ChevronDown, Pin, Users } from 'lucide-react';
import type { ChatMenuItems } from '../hooks/useChatActions';
import type { InboxCategory, InboxConversation } from '../hooks/useInboxConversations';
import { textDirection } from '@/utils/text-direction';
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

/** A person's photo, or their initial on a colour derived from it. */
export const PersonAvatar: React.FC<{
  name?: string;
  avatarUrl?: string | null;
  size?: number;
}> = ({ name, avatarUrl, size = 48 }) => {
  const initial = (name || '').trim().charAt(0).toUpperCase();
  return (
    <span
      className="wl-conv__avatar"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: avatarUrl ? 'transparent' : AvatarNamesMap[initial] || '#8c8c8c',
      }}
      aria-hidden
    >
      {avatarUrl ? <img src={avatarUrl} alt="" /> : initial}
    </span>
  );
};

/** Round avatar: a person, a group, the project's colour, or a name-derived one for clients. */
export const ConversationAvatar: React.FC<{
  conversation: Pick<InboxConversation, 'name' | 'colorCode' | 'category' | 'avatarUrl'>;
  size?: number;
}> = ({ conversation, size = 48 }) => {
  if (conversation.category === 'direct' || conversation.avatarUrl) {
    return <PersonAvatar name={conversation.name} avatarUrl={conversation.avatarUrl} size={size} />;
  }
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
      {conversation.category === 'group' ? <Users size="1.25em" /> : initial}
    </span>
  );
};

interface ConversationListItemProps {
  conversation: InboxConversation;
  isActive: boolean;
  isPinned: boolean;
  showCategoryTag?: boolean;
  /** Actions for this chat: behind the arrow, and on right-click or long-press. */
  menuItems: ChatMenuItems;
  onClick: () => void;
}

const ConversationListItem: React.FC<ConversationListItemProps> = ({
  conversation,
  isActive,
  isPinned,
  showCategoryTag,
  menuItems,
  onClick,
}) => {
  const { t, i18n } = useTranslation('home-inbox');
  const unread = !!conversation.unreadCount;
  const author = conversation.isOwnLast
    ? t('you', { defaultValue: 'You' })
    : conversation.authorName;
  const categoryLabels: Record<InboxCategory, string> = {
    direct: t('categoryPersonal', { defaultValue: 'Personal' }),
    group: t('categoryGroup', { defaultValue: 'Group' }),
    project: t('categoryProject', { defaultValue: 'Project' }),
    client: t('categoryClient', { defaultValue: 'Client' }),
  };
  // The server sends a lone microphone for a voice message, so it can be worded here.
  const preview =
    (conversation.lastMessage === '🎤'
      ? `🎤 ${t('voiceMessage', { defaultValue: 'Voice message' })}`
      : conversation.lastMessage) ||
    (conversation.category === 'project'
      ? t('noUpdatesYet', { defaultValue: 'No updates yet' })
      : t('noMessagesYet', { defaultValue: 'No messages yet' }));

  const menuLabel = t('chatMenu', { defaultValue: 'Chat options' });

  return (
    <Dropdown menu={{ items: menuItems }} trigger={['contextMenu']}>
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
            <span className="wl-conv__preview" dir={textDirection(conversation.lastMessage)}>
              {author && conversation.lastMessage && (
                <span className="wl-conv__author">{author}:</span>
              )}
              <span>{preview}</span>
            </span>
            <span className="wl-conv__badges">
              {showCategoryTag && (
                <span className="wl-conv__tag">{categoryLabels[conversation.category]}</span>
              )}
              {conversation.isMuted && (
                <BellOff
                  size={14}
                  className="wl-conv__pin"
                  role="img"
                  aria-label={t('muted', { defaultValue: 'Muted' })}
                />
              )}
              {isPinned && <Pin size={14} fill="currentColor" className="wl-conv__pin" />}
              {unread && (
                <span className={`wl-conv__unread${conversation.isMuted ? ' is-muted' : ''}`}>
                  {conversation.unreadCount}
                </span>
              )}
              {/* The menu is a React child of the row: its clicks must not open the chat. */}
              <span onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                <Dropdown menu={{ items: menuItems }} trigger={['click']} placement="bottomRight">
                  <button
                    type="button"
                    className="wl-conv__menu"
                    aria-label={menuLabel}
                    title={menuLabel}
                  >
                    <ChevronDown size={16} />
                  </button>
                </Dropdown>
              </span>
            </span>
          </div>
        </div>
      </div>
    </Dropdown>
  );
};

export default ConversationListItem;
