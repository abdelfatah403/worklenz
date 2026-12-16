import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar, Empty, Popover, Skeleton, Tag, Typography } from '@/shared/antd-imports';

import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { useProjectChatParticipants } from '@/hooks/useProjectChatParticipants';
import { IProjectChatParticipant } from '@/types/project/projectComments.types';

interface ChatParticipantsButtonProps {
  projectId: string;
}

const MAX_VISIBLE_AVATARS = 3;

/** Header button of a project chat: who takes part in it (can read it, write in it and be mentioned). */
export const ChatParticipantsButton: React.FC<ChatParticipantsButtonProps> = memo(({ projectId }) => {
  const { t } = useTranslation('home-inbox');
  const { participants, isLoading } = useProjectChatParticipants(projectId);

  const label = t('chatParticipants.title', {
    defaultValue: 'People in this chat ({{count}})',
    count: participants.length,
  });

  const content = isLoading ? (
    <Skeleton active paragraph={{ rows: 3 }} title={false} />
  ) : participants.length === 0 ? (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={t('chatParticipants.empty', { defaultValue: 'No one is in this chat yet' })}
    />
  ) : (
    <ul className="wl-chat__participants-list" aria-label={label}>
      {participants.map(participant => (
        <ParticipantRow key={participant.id} participant={participant} />
      ))}
    </ul>
  );

  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      title={label}
      content={content}
      overlayClassName="wl-chat__participants-popover"
    >
      <button
        type="button"
        className="wl-chat__participants-btn"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
      >
        <Avatar.Group size={24} max={{ count: MAX_VISIBLE_AVATARS }}>
          {participants.map(participant => (
            <SingleAvatar
              key={participant.id}
              avatarUrl={participant.avatar_url ?? undefined}
              name={participant.name ?? participant.email ?? undefined}
              size={24}
              marginRight={0}
            />
          ))}
        </Avatar.Group>
      </button>
    </Popover>
  );
});

ChatParticipantsButton.displayName = 'ChatParticipantsButton';

const ParticipantRow: React.FC<{ participant: IProjectChatParticipant }> = ({ participant }) => {
  const { t } = useTranslation('home-inbox');
  const roleLabel = participant.role_name
    ? t(`chatParticipants.roles.${participant.role_name}`, { defaultValue: participant.role_name })
    : null;

  return (
    <li className="wl-chat__participants-item">
      <SingleAvatar
        avatarUrl={participant.avatar_url ?? undefined}
        name={participant.name ?? participant.email ?? undefined}
        size={28}
      />
      <div className="wl-chat__participants-text">
        <Typography.Text ellipsis>{participant.name ?? participant.email}</Typography.Text>
        {roleLabel && (
          <Typography.Text type="secondary" className="wl-chat__participants-role">
            {roleLabel}
          </Typography.Text>
        )}
      </div>
      {!participant.is_project_member && (
        <Tag className="wl-chat__participants-tag">
          {t('chatParticipants.chatOnly', { defaultValue: 'Chat access' })}
        </Tag>
      )}
    </li>
  );
};
