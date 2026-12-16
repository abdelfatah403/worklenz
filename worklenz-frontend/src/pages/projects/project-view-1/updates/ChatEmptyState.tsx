import React from 'react';
import { useTranslation } from 'react-i18next';
import { PersonAvatar } from '@/pages/home/home-inbox/components/ConversationListItem';
import { ITeamChat } from '@/types/home/team-chat.types';

const MAX_GROUP_AVATARS = 3;

interface ChatEmptyStateProps {
  chat: Pick<ITeamChat, 'type' | 'name' | 'image_url' | 'members'>;
  userId?: string;
  sending: boolean;
  onSayHello: () => void;
}

/** A personal or group chat without messages: who it is with, and a one-click hello. */
const ChatEmptyState: React.FC<ChatEmptyStateProps> = ({ chat, userId, sending, onSayHello }) => {
  const { t } = useTranslation('project-view-updates');
  const others = chat.members.filter(member => member.user_id !== userId);
  const isGroup = chat.type === 'group';
  const name = isGroup ? chat.name : others[0]?.name;

  return (
    <div className="chat-empty-state">
      <div className="chat-empty-state__avatars" aria-hidden>
        {isGroup && !chat.image_url ? (
          others
            .slice(0, MAX_GROUP_AVATARS)
            .map(member => (
              <PersonAvatar
                key={member.user_id}
                name={member.name}
                avatarUrl={member.avatar_url}
                size={64}
              />
            ))
        ) : (
          <PersonAvatar
            name={name || ''}
            avatarUrl={isGroup ? chat.image_url : others[0]?.avatar_url}
            size={88}
          />
        )}
      </div>
      <strong>{name}</strong>
      <p>{t('noMessagesTitle', { defaultValue: 'No messages yet' })}</p>
      <button
        type="button"
        className="chat-empty-state__hello"
        disabled={sending}
        onClick={onSayHello}
      >
        {t('chatEmptyState', { defaultValue: 'Say hello 👋' })}
      </button>
    </div>
  );
};

export default ChatEmptyState;
