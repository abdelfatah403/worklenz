import React from 'react';
import { useTranslation } from 'react-i18next';
import { useParticipants } from '@livekit/components-react';
import type { Participant } from 'livekit-client';
import { AudioMutedOutlined, AudioOutlined, UserDeleteOutlined } from '@ant-design/icons';
import {
  Avatar,
  Button,
  Drawer,
  Empty,
  List,
  Popconfirm,
  Space,
  Tag,
  Typography,
  UserOutlined,
  message,
  theme,
} from '@/shared/antd-imports';
import { useRemoveMeetingParticipantMutation } from '@/api/meetings/meetings.api.service';

interface MeetingParticipantsDrawerProps {
  open: boolean;
  meetingId: string;
  onClose: () => void;
}

interface IParticipantMetadata {
  userId?: string;
  name?: string;
  avatarUrl?: string | null;
  isAdmin?: boolean;
}

const parseParticipantMetadata = (participant: Participant): IParticipantMetadata => {
  if (!participant.metadata) return {};
  try {
    return JSON.parse(participant.metadata) as IParticipantMetadata;
  } catch {
    return {};
  }
};

/** Participant identity is `userId` or `userId:clientInstanceId`; metadata carries the clean id. */
const resolveUserId = (participant: Participant, metadata: IParticipantMetadata): string =>
  metadata.userId || participant.identity.split(':')[0];

/**
 * Lets the room admin see who is connected and remove someone from the room.
 * Must be rendered inside <LiveKitRoom> so the participant list stays live.
 */
export const MeetingParticipantsDrawer: React.FC<MeetingParticipantsDrawerProps> = ({
  open,
  meetingId,
  onClose,
}) => {
  const { t } = useTranslation('meetings');
  const { token } = theme.useToken();
  const participants = useParticipants();
  const [removeParticipant] = useRemoveMeetingParticipantMutation();
  const [removingUserId, setRemovingUserId] = React.useState<string | null>(null);

  const handleRemove = async (userId: string) => {
    try {
      setRemovingUserId(userId);
      await removeParticipant({ meetingId, userId }).unwrap();
      message.success(
        t('participantRemovedToast', { defaultValue: 'Participant removed from the room' })
      );
    } catch {
      message.error(
        t('participantRemoveErrorToast', { defaultValue: 'Failed to remove participant' })
      );
    } finally {
      setRemovingUserId(null);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={Math.min(400, typeof window !== 'undefined' ? window.innerWidth : 400)}
      title={t('participantsTitle', {
        total: participants.length,
        defaultValue: 'Participants ({{total}})',
      })}
    >
      {participants.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('noParticipants', { defaultValue: 'No one is in the room yet.' })}
        />
      ) : (
        <List
          dataSource={participants}
          renderItem={participant => {
            const metadata = parseParticipantMetadata(participant);
            const userId = resolveUserId(participant, metadata);
            const displayName = participant.name || metadata.name || participant.identity;
            const canRemove = !participant.isLocal && !metadata.isAdmin;

            return (
              <List.Item
                key={participant.identity}
                actions={
                  canRemove
                    ? [
                        <Popconfirm
                          key="remove"
                          title={t('removeParticipantConfirmTitle', {
                            name: displayName,
                            defaultValue: 'Remove {{name}} from the room?',
                          })}
                          description={t('removeParticipantConfirmBody', {
                            defaultValue:
                              'They will be disconnected and must ask to join again.',
                          })}
                          okText={t('removeParticipantConfirmOk', { defaultValue: 'Remove' })}
                          cancelText={t('cancelButton', { defaultValue: 'Cancel' })}
                          okButtonProps={{ danger: true }}
                          onConfirm={() => handleRemove(userId)}
                        >
                          <Button
                            size="small"
                            danger
                            icon={<UserDeleteOutlined />}
                            loading={removingUserId === userId}
                            aria-label={t('removeParticipantButton', {
                              name: displayName,
                              defaultValue: 'Remove {{name}}',
                            })}
                          >
                            {t('removeParticipantAction', { defaultValue: 'Remove' })}
                          </Button>
                        </Popconfirm>,
                      ]
                    : undefined
                }
              >
                <List.Item.Meta
                  avatar={
                    <Avatar src={metadata.avatarUrl || undefined} icon={<UserOutlined />} />
                  }
                  title={
                    <Space size={6} wrap>
                      <Typography.Text strong>{displayName}</Typography.Text>
                      {participant.isLocal && (
                        <Tag>{t('youBadge', { defaultValue: 'You' })}</Tag>
                      )}
                      {metadata.isAdmin && (
                        <Tag color="gold">{t('roomAdminBadge', { defaultValue: 'Room Admin' })}</Tag>
                      )}
                    </Space>
                  }
                  description={
                    participant.isMicrophoneEnabled ? (
                      <Typography.Text style={{ color: token.colorSuccess }}>
                        <AudioOutlined /> {t('micOn', { defaultValue: 'Mic on' })}
                      </Typography.Text>
                    ) : (
                      <Typography.Text type="secondary">
                        <AudioMutedOutlined /> {t('micOff', { defaultValue: 'Muted' })}
                      </Typography.Text>
                    )
                  }
                />
              </List.Item>
            );
          }}
        />
      )}
    </Drawer>
  );
};
