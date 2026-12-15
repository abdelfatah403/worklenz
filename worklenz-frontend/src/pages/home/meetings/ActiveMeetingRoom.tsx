import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LiveKitRoom, VideoConference } from '@livekit/components-react';
import '@livekit/components-styles';
import { AudioMutedOutlined } from '@ant-design/icons';
import {
  Avatar,
  Badge,
  Button,
  Flex,
  Popconfirm,
  Space,
  Tag,
  Tooltip,
  Typography,
  ArrowLeftOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CrownOutlined,
  DeleteOutlined,
  LinkOutlined,
  TeamOutlined,
  UserOutlined,
  message,
  theme,
} from '@/shared/antd-imports';
import { useSocket } from '@/socket/socketContext';
import {
  useDeleteMeetingMutation,
  useGetJoinRequestsQuery,
  useMuteAllParticipantsMutation,
  useRespondToJoinRequestMutation,
} from '@/api/meetings/meetings.api.service';
import {
  IMeetingLifecycleSocketPayload,
  IMeetingParticipantRemovedSocketPayload,
  IMeetingSummary,
  IMeetingTokenResponse,
} from '@/types/meetings/meetings.types';
import { AdminJoinRequestsDrawer } from './AdminJoinRequestsDrawer';
import { MeetingParticipantsDrawer } from './MeetingParticipantsDrawer';
import { ScreenShareFallbackButton } from './ScreenShareFallbackButton';
import { useMeetingCountdown } from './meetingTimeUtils';

interface ActiveMeetingRoomProps {
  meeting: IMeetingSummary;
  tokenData: IMeetingTokenResponse;
  onLeave: () => void;
}

export const ActiveMeetingRoom: React.FC<ActiveMeetingRoomProps> = ({
  meeting,
  tokenData,
  onLeave,
}) => {
  const { t } = useTranslation('meetings');
  const { token } = theme.useToken();
  const { socket } = useSocket();
  const countdown = useMeetingCountdown(tokenData.expiresAt || meeting.expires_at);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [participantsDrawerOpen, setParticipantsDrawerOpen] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const hasConnectedRef = React.useRef(false);
  const hasLeftRef = React.useRef(false);

  const triggerLeave = React.useCallback(() => {
    if (hasLeftRef.current) return;
    hasLeftRef.current = true;
    hasConnectedRef.current = false;
    onLeave();
  }, [onLeave]);

  const { data: requestsRes, isLoading: isRequestsLoading } = useGetJoinRequestsQuery(meeting.id, {
    skip: !tokenData.isAdmin,
    pollingInterval: tokenData.isAdmin ? 5000 : 0,
  });

  const [respondToJoinRequest] = useRespondToJoinRequestMutation();
  const [deleteMeeting, { isLoading: isDeleting }] = useDeleteMeetingMutation();
  const [muteAllParticipants, { isLoading: isMutingAll }] = useMuteAllParticipantsMutation();

  const allRequests = requestsRes?.body ?? [];
  const pendingRequests = allRequests.filter(req => req.status === 'pending');

  useEffect(() => {
    if (countdown.isExpired) {
      message.info(
        t('roomExpiredClosed', {
          defaultValue: 'Meeting duration ended and the room was closed.',
        })
      );
      triggerLeave();
    }
  }, [countdown.isExpired, triggerLeave, t]);

  useEffect(() => {
    if (!socket) return;

    const handleRoomClosed = (payload: IMeetingLifecycleSocketPayload) => {
      if (payload?.meetingId === meeting.id) {
        message.info(
          t('roomClosedByAdminOrTimer', {
            defaultValue: 'This meeting room has ended.',
          })
        );
        triggerLeave();
      }
    };

    socket.on('meetings:expired', handleRoomClosed);
    socket.on('meetings:deleted', handleRoomClosed);

    const handleParticipantRemoved = (payload: IMeetingParticipantRemovedSocketPayload) => {
      if (payload?.meetingId === meeting.id) {
        message.warning(
          t('removedByAdminToast', {
            defaultValue: 'The room admin removed you from this meeting.',
          })
        );
        triggerLeave();
      }
    };
    socket.on('meetings:participant-removed', handleParticipantRemoved);

    return () => {
      socket.removeListener('meetings:expired', handleRoomClosed);
      socket.removeListener('meetings:deleted', handleRoomClosed);
      socket.removeListener('meetings:participant-removed', handleParticipantRemoved);
    };
  }, [socket, meeting.id, triggerLeave, t]);

  const handleCopyInviteLink = async () => {
    const shareUrl = `${window.location.origin}/worklenz/home/meetings/${meeting.id}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      message.success(t('linkCopiedToast', { defaultValue: 'Room link copied to clipboard' }));
    } catch {
      message.error(t('linkCopyFailedToast', { defaultValue: 'Could not copy link' }));
    }
  };

  const handleRespond = async (requestId: string, action: 'approve' | 'reject') => {
    try {
      setRespondingId(requestId);
      await respondToJoinRequest({
        meetingId: meeting.id,
        requestId,
        action,
      }).unwrap();
      message.success(
        action === 'approve'
          ? t('participantApprovedToast', { defaultValue: 'Participant approved to join' })
          : t('participantDeclinedToast', { defaultValue: 'Join request declined' })
      );
    } catch {
      message.error(t('respondErrorToast', { defaultValue: 'Failed to update join request' }));
    } finally {
      setRespondingId(null);
    }
  };

  const handleMuteAll = async () => {
    try {
      await muteAllParticipants(meeting.id).unwrap();
      message.success(
        t('muteAllSuccessToast', { defaultValue: 'Everyone else has been muted' })
      );
    } catch {
      message.error(t('muteAllErrorToast', { defaultValue: 'Failed to mute participants' }));
    }
  };

  const handleEndAndDelete = async () => {
    try {
      await deleteMeeting(meeting.id).unwrap();
      message.success(t('roomDeletedToast', { defaultValue: 'Meeting room ended and deleted' }));
      triggerLeave();
    } catch {
      message.error(t('roomDeleteErrorToast', { defaultValue: 'Failed to delete meeting room' }));
    }
  };

  return (
    <Flex
      vertical
      style={{
        height: '100%',
        width: '100%',
        overflow: 'hidden',
        background: token.colorBgContainer,
      }}
    >
      {/* Top Meeting Control Header */}
      <Flex
        justify="space-between"
        align="center"
        wrap="wrap"
        gap={12}
        style={{
          padding: '10px 16px',
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorBgElevated,
          flexShrink: 0,
        }}
      >
        <Space size={10} wrap>
          <Button
            size="small"
            icon={<ArrowLeftOutlined />}
            onClick={triggerLeave}
            aria-label={t('leaveRoomButton', { defaultValue: 'Leave Room' })}
          >
            {t('leaveRoomButton', { defaultValue: 'Leave Room' })}
          </Button>

          <Typography.Text strong style={{ fontSize: 15 }}>
            {meeting.title}
          </Typography.Text>

          {tokenData.isAdmin && (
            <Tag color="gold" icon={<CrownOutlined />}>
              {t('roomAdminBadge', { defaultValue: 'Room Admin' })}
            </Tag>
          )}

          <Tag
            icon={<ClockCircleOutlined />}
            color={countdown.isEndingSoon ? 'error' : 'processing'}
          >
            {t('expiresInBadge', {
              time: countdown.formatted,
              defaultValue: 'Ends in {{time}}',
            })}
          </Tag>
        </Space>

        <Space size={8} wrap>
          <Tooltip title={t('copyInviteLinkTooltip', { defaultValue: 'Copy room link' })}>
            <Button size="small" icon={<LinkOutlined />} onClick={handleCopyInviteLink}>
              {t('copyLinkButton', { defaultValue: 'Copy Link' })}
            </Button>
          </Tooltip>

          {tokenData.isAdmin && (
            <>
              <Badge count={pendingRequests.length} size="small">
                <Button
                  size="small"
                  type={pendingRequests.length > 0 ? 'primary' : 'default'}
                  icon={<TeamOutlined />}
                  onClick={() => setDrawerOpen(true)}
                >
                  {t('joinRequestsButton', { defaultValue: 'Join Requests' })}
                </Button>
              </Badge>

              <Button
                size="small"
                icon={<TeamOutlined />}
                onClick={() => setParticipantsDrawerOpen(true)}
              >
                {t('participantsButton', { defaultValue: 'Participants' })}
              </Button>

              <Popconfirm
                title={t('muteAllConfirmTitle', { defaultValue: 'Mute everyone?' })}
                description={t('muteAllConfirmBody', {
                  defaultValue: 'Everyone else will be muted. They can unmute themselves.',
                })}
                okText={t('muteAllConfirmOk', { defaultValue: 'Mute All' })}
                cancelText={t('cancelButton', { defaultValue: 'Cancel' })}
                okButtonProps={{ loading: isMutingAll }}
                onConfirm={handleMuteAll}
              >
                <Button size="small" icon={<AudioMutedOutlined />} loading={isMutingAll}>
                  {t('muteAllButton', { defaultValue: 'Mute All' })}
                </Button>
              </Popconfirm>

              <Popconfirm
                title={t('endRoomConfirmTitle', { defaultValue: 'End and delete this room?' })}
                description={t('endRoomConfirmBody', {
                  defaultValue: 'Everyone will be disconnected immediately.',
                })}
                okText={t('endRoomConfirmOk', { defaultValue: 'End Room' })}
                cancelText={t('cancelButton', { defaultValue: 'Cancel' })}
                okButtonProps={{ danger: true, loading: isDeleting }}
                onConfirm={handleEndAndDelete}
              >
                <Button size="small" danger icon={<DeleteOutlined />} loading={isDeleting}>
                  {t('endRoomButton', { defaultValue: 'End Room' })}
                </Button>
              </Popconfirm>
            </>
          )}
        </Space>
      </Flex>

      {/* Instant Inline Knock Banner for Admin */}
      {tokenData.isAdmin && pendingRequests.length > 0 && (
        <Flex
          justify="space-between"
          align="center"
          wrap="wrap"
          gap={12}
          style={{
            padding: '8px 16px',
            background: token.colorInfoBg,
            borderBottom: `1px solid ${token.colorInfoBorder}`,
            flexShrink: 0,
          }}
        >
          <Space size={10} wrap>
            <Avatar
              size="small"
              src={pendingRequests[0].avatar_url || undefined}
              icon={<UserOutlined />}
            />
            <Typography.Text style={{ fontSize: 13 }}>
              {pendingRequests.length === 1
                ? t('knockSingleBanner', {
                    name: pendingRequests[0].user_name,
                    defaultValue: '{{name}} wants to join this room',
                  })
                : t('knockMultiBanner', {
                    name: pendingRequests[0].user_name,
                    count: pendingRequests.length - 1,
                    defaultValue: '{{name}} and {{count}} other(s) want to join',
                  })}
            </Typography.Text>
          </Space>

          <Space size={8}>
            <Button
              size="small"
              type="primary"
              icon={<CheckOutlined />}
              loading={respondingId === pendingRequests[0].id}
              onClick={() => handleRespond(pendingRequests[0].id, 'approve')}
            >
              {t('approveAction', { defaultValue: 'Approve' })}
            </Button>
            <Button
              size="small"
              danger
              icon={<CloseOutlined />}
              loading={respondingId === pendingRequests[0].id}
              onClick={() => handleRespond(pendingRequests[0].id, 'reject')}
            >
              {t('declineAction', { defaultValue: 'Decline' })}
            </Button>
            {pendingRequests.length > 1 && (
              <Button size="small" type="link" onClick={() => setDrawerOpen(true)}>
                {t('viewAllRequestsAction', { defaultValue: 'View All' })}
              </Button>
            )}
          </Space>
        </Flex>
      )}

      {/* LiveKit Conference Area */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', background: '#111111' }}>
        <LiveKitRoom
          serverUrl={tokenData.wsUrl}
          token={tokenData.token}
          connect={true}
          video={false}
          audio={false}
          data-lk-theme="default"
          style={{ height: '100%', width: '100%' }}
          onConnected={() => {
            hasConnectedRef.current = true;
          }}
          onDisconnected={() => {
            if (hasConnectedRef.current) {
              triggerLeave();
            }
          }}
          onError={err => {
            const msg = err?.message || '';
            if (msg.toLowerCase().includes('client initiated disconnect')) {
              return;
            }
            console.error('[LiveKit] Room error:', err);
            message.error(msg || t('livekitErrorToast', { defaultValue: 'Media connection error' }));
          }}
        >
          <VideoConference />
          <ScreenShareFallbackButton />
          {tokenData.isAdmin && (
            <MeetingParticipantsDrawer
              open={participantsDrawerOpen}
              meetingId={meeting.id}
              onClose={() => setParticipantsDrawerOpen(false)}
            />
          )}
        </LiveKitRoom>
      </div>

      {tokenData.isAdmin && (
        <AdminJoinRequestsDrawer
          open={drawerOpen}
          meetingTitle={meeting.title}
          requests={allRequests}
          isLoading={isRequestsLoading}
          respondingId={respondingId}
          onClose={() => setDrawerOpen(false)}
          onRespond={handleRespond}
        />
      )}
    </Flex>
  );
};
