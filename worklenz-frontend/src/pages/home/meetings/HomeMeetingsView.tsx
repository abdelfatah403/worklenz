import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Popconfirm,
  Result,
  Row,
  Skeleton,
  Space,
  Tag,
  Tooltip,
  Typography,
  ClockCircleOutlined,
  CrownOutlined,
  DeleteOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  TeamOutlined,
  UserOutlined,
  message,
  theme,
} from '@/shared/antd-imports';
import { VideoCameraOutlined } from '@ant-design/icons';
import { useSocket } from '@/socket/socketContext';
import {
  useCancelJoinRequestMutation,
  useCreateMeetingMutation,
  useDeleteMeetingMutation,
  useGetJoinRequestsQuery,
  useGetMeetingByIdQuery,
  useGetMeetingsQuery,
  useGetMeetingTokenMutation,
  useRequestToJoinMeetingMutation,
  useRespondToJoinRequestMutation,
} from '@/api/meetings/meetings.api.service';
import {
  ICreateMeetingRequest,
  IMeetingJoinResponseSocketPayload,
  IMeetingSummary,
  IMeetingTokenResponse,
} from '@/types/meetings/meetings.types';
import { ActiveMeetingRoom } from './ActiveMeetingRoom';
import { AdminJoinRequestsDrawer } from './AdminJoinRequestsDrawer';
import { CreateMeetingModal } from './CreateMeetingModal';
import { useMeetingCountdown } from './meetingTimeUtils';
import { WaitingApprovalCard } from './WaitingApprovalCard';

export const HomeMeetingsView: React.FC = () => {
  const { t } = useTranslation('meetings');
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { meetingId: routeMeetingId } = useParams<{ meetingId?: string }>();
  const { socket } = useSocket();

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [activeTokenData, setActiveTokenData] = useState<IMeetingTokenResponse | null>(null);
  const [activeMeetingId, setActiveMeetingId] = useState<string | null>(null);
  const [activeMeetingSnapshot, setActiveMeetingSnapshot] = useState<IMeetingSummary | null>(null);
  const [waitingMeetingId, setWaitingMeetingId] = useState<string | null>(null);
  const [drawerMeeting, setDrawerMeeting] = useState<IMeetingSummary | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [joiningId, setJoiningId] = useState<string | null>(null);

  const clientInstanceId = useMemo(() => Math.random().toString(36).slice(2, 10), []);
  const isFetchingTokenRef = useRef(false);
  const autoHandledRouteIdRef = useRef<string | null>(null);
  const isLeavingRef = useRef(false);

  const {
    data: meetingsRes,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useGetMeetingsQuery(undefined, {
    pollingInterval: waitingMeetingId ? 4000 : 15000,
  });

  const { data: directMeetingRes, isLoading: isLoadingDirectMeeting } = useGetMeetingByIdQuery(
    routeMeetingId ?? '',
    {
      skip: !routeMeetingId,
      pollingInterval: waitingMeetingId ? 4000 : 0,
    }
  );

  const [createMeeting, { isLoading: isCreating }] = useCreateMeetingMutation();
  const [deleteMeeting] = useDeleteMeetingMutation();
  const [requestToJoin, { isLoading: isRequestingJoin }] = useRequestToJoinMeetingMutation();
  const [cancelJoinRequest, { isLoading: isCancellingJoin }] = useCancelJoinRequestMutation();
  const [getMeetingToken] = useGetMeetingTokenMutation();
  const [respondToJoinRequest] = useRespondToJoinRequestMutation();

  const { data: drawerRequestsRes, isLoading: isDrawerRequestsLoading } = useGetJoinRequestsQuery(
    drawerMeeting?.id ?? '',
    { skip: !drawerMeeting }
  );

  const livekitConfigured = meetingsRes?.body?.livekitConfigured ?? true;
  const meetings = useMemo(() => meetingsRes?.body?.meetings ?? [], [meetingsRes]);
  const directMeeting = directMeetingRes?.body?.meeting ?? null;

  const enterMeetingWithToken = useCallback(
    async (meeting: IMeetingSummary) => {
      if (isFetchingTokenRef.current) return;
      isLeavingRef.current = false;
      isFetchingTokenRef.current = true;
      try {
        setJoiningId(meeting.id);
        const res = await getMeetingToken({
          meetingId: meeting.id,
          clientInstanceId,
        }).unwrap();
        if (!res.done || !res.body) {
          message.error(
            res.message ||
              t('joinFailedToast', { defaultValue: 'Unable to connect to meeting room' })
          );
          return;
        }
        setWaitingMeetingId(null);
        setActiveMeetingSnapshot(meeting);
        setActiveMeetingId(meeting.id);
        setActiveTokenData(res.body);
        autoHandledRouteIdRef.current = meeting.id;
        navigate(`/worklenz/home/meetings/${meeting.id}`, { replace: true });
      } catch (err: unknown) {
        const errData = err as { data?: { message?: string; body?: { code?: string } } };
        const code = errData?.data?.body?.code;
        if (code === 'LIVEKIT_NOT_CONFIGURED') {
          message.warning(
            t('livekitMissingToast', {
              defaultValue:
                'Please add LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET to your .env file to start video calls.',
            })
          );
        } else {
          message.error(
            errData?.data?.message ||
              t('joinFailedToast', { defaultValue: 'Unable to connect to meeting room' })
          );
        }
      } finally {
        isFetchingTokenRef.current = false;
        setJoiningId(null);
      }
    },
    [clientInstanceId, getMeetingToken, navigate, t]
  );

  const handleJoinAction = useCallback(
    async (meeting: IMeetingSummary) => {
      if (meeting.is_admin || meeting.my_join_status === 'approved') {
        await enterMeetingWithToken(meeting);
        return;
      }

      if (meeting.my_join_status === 'pending') {
        setWaitingMeetingId(meeting.id);
        navigate(`/worklenz/home/meetings/${meeting.id}`, { replace: true });
        return;
      }

      try {
        setJoiningId(meeting.id);
        const res = await requestToJoin(meeting.id).unwrap();
        if (res.body?.status === 'approved') {
          await enterMeetingWithToken(meeting);
        } else {
          setWaitingMeetingId(meeting.id);
          navigate(`/worklenz/home/meetings/${meeting.id}`, { replace: true });
          message.info(
            t('joinRequestSentToast', {
              defaultValue: 'Join request sent to the room admin.',
            })
          );
        }
      } catch (err: unknown) {
        const errData = err as { data?: { message?: string } };
        message.error(
          errData?.data?.message ||
            t('joinRequestFailedToast', { defaultValue: 'Failed to send join request' })
        );
      } finally {
        setJoiningId(null);
      }
    },
    [enterMeetingWithToken, navigate, requestToJoin, t]
  );

  useEffect(() => {
    if (!routeMeetingId) {
      autoHandledRouteIdRef.current = null;
      isLeavingRef.current = false;
    }
  }, [routeMeetingId]);

  // Handle direct URL navigation (/worklenz/home/meetings/:meetingId) exactly once per route
  useEffect(() => {
    if (
      !routeMeetingId ||
      isLeavingRef.current ||
      isLoading ||
      isLoadingDirectMeeting ||
      activeTokenData ||
      waitingMeetingId === routeMeetingId ||
      autoHandledRouteIdRef.current === routeMeetingId
    ) {
      return;
    }
    const target = meetings.find(item => item.id === routeMeetingId) ?? directMeeting;
    if (!target) return;

    autoHandledRouteIdRef.current = routeMeetingId;

    if (target.is_admin || target.my_join_status === 'approved') {
      void enterMeetingWithToken(target);
    } else if (target.my_join_status === 'pending' || target.my_join_status === 'rejected') {
      setWaitingMeetingId(target.id);
    } else {
      void handleJoinAction(target);
    }
  }, [
    routeMeetingId,
    isLoading,
    isLoadingDirectMeeting,
    meetings,
    directMeeting,
    activeTokenData,
    waitingMeetingId,
    enterMeetingWithToken,
    handleJoinAction,
  ]);

  // Auto-enter when waiting user gets approved via polling or socket
  const waitingMeeting = useMemo(() => {
    if (!waitingMeetingId) return null;
    return (
      meetings.find(m => m.id === waitingMeetingId) ??
      (directMeeting?.id === waitingMeetingId ? directMeeting : null)
    );
  }, [meetings, directMeeting, waitingMeetingId]);

  useEffect(() => {
    if (
      waitingMeeting &&
      waitingMeeting.my_join_status === 'approved' &&
      !activeTokenData &&
      !isFetchingTokenRef.current
    ) {
      message.success(
        t('approvedEnteringToast', {
          defaultValue: 'Room admin approved your request! Connecting...',
        })
      );
      void enterMeetingWithToken(waitingMeeting);
    }
  }, [waitingMeeting, activeTokenData, enterMeetingWithToken, t]);

  useEffect(() => {
    if (!socket || !waitingMeetingId) return;

    const handleJoinResponse = (payload: IMeetingJoinResponseSocketPayload) => {
      if (payload.meetingId !== waitingMeetingId) return;
      void refetch();
      if (payload.status === 'rejected') {
        message.warning(
          t('requestDeclinedToast', {
            defaultValue: 'Your request to join was declined by the room admin.',
          })
        );
      }
    };

    socket.on('meetings:join-response', handleJoinResponse);
    return () => {
      socket.removeListener('meetings:join-response', handleJoinResponse);
    };
  }, [socket, waitingMeetingId, refetch, t]);

  const handleLeaveRoom = useCallback(() => {
    isLeavingRef.current = true;
    const leavingId = routeMeetingId ?? activeMeetingId;
    if (leavingId) {
      autoHandledRouteIdRef.current = leavingId;
    }
    setActiveTokenData(null);
    setActiveMeetingId(null);
    setActiveMeetingSnapshot(null);
    setWaitingMeetingId(null);
    navigate('/worklenz/home/meetings', { replace: true });
    void refetch();
  }, [activeMeetingId, navigate, refetch, routeMeetingId]);

  const handleCreateMeeting = async (values: ICreateMeetingRequest) => {
    try {
      const res = await createMeeting(values).unwrap();
      if (!res.done || !res.body) {
        message.error(
          res.message ||
            t('roomCreateFailedToast', { defaultValue: 'Failed to create meeting room' })
        );
        return;
      }
      setCreateModalOpen(false);
      message.success(t('roomCreatedToast', { defaultValue: 'Meeting room created' }));
      if (livekitConfigured) {
        await enterMeetingWithToken(res.body);
      }
    } catch (err: unknown) {
      const errData = err as { data?: { message?: string } };
      message.error(
        errData?.data?.message ||
          t('roomCreateFailedToast', { defaultValue: 'Failed to create meeting room' })
      );
    }
  };

  const handleDeleteRoom = async (meetingId: string) => {
    try {
      await deleteMeeting(meetingId).unwrap();
      message.success(t('roomDeletedToast', { defaultValue: 'Meeting room ended and deleted' }));
    } catch {
      message.error(t('roomDeleteErrorToast', { defaultValue: 'Failed to delete meeting room' }));
    }
  };

  const handleCopyRoomLink = async (meetingId: string) => {
    const shareUrl = `${window.location.origin}/worklenz/home/meetings/${meetingId}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      message.success(t('linkCopiedToast', { defaultValue: 'Room link copied to clipboard' }));
    } catch {
      message.error(t('linkCopyFailedToast', { defaultValue: 'Could not copy link' }));
    }
  };

  const handleDrawerRespond = async (requestId: string, action: 'approve' | 'reject') => {
    if (!drawerMeeting) return;
    try {
      setRespondingId(requestId);
      await respondToJoinRequest({
        meetingId: drawerMeeting.id,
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

  const activeMeeting = useMemo(
    () =>
      activeMeetingId
        ? meetings.find(m => m.id === activeMeetingId) ??
          (directMeeting?.id === activeMeetingId ? directMeeting : null) ??
          activeMeetingSnapshot
        : null,
    [meetings, directMeeting, activeMeetingId, activeMeetingSnapshot]
  );

  // 1. Active LiveKit Conference View
  if (activeTokenData && activeMeeting) {
    return (
      <ActiveMeetingRoom
        meeting={activeMeeting}
        tokenData={activeTokenData}
        onLeave={handleLeaveRoom}
      />
    );
  }

  // 2. Waiting for Admin Approval View
  if (waitingMeeting) {
    return (
      <WaitingApprovalCard
        meeting={waitingMeeting}
        isRequesting={isRequestingJoin}
        isCancelling={isCancellingJoin}
        onBack={handleLeaveRoom}
        onCancelRequest={async () => {
          await cancelJoinRequest(waitingMeeting.id);
          handleLeaveRoom();
        }}
        onRequestAgain={() => {
          void requestToJoin(waitingMeeting.id);
        }}
      />
    );
  }

  // 3. Rooms Directory View
  return (
    <div style={{ padding: 24, height: '100%', boxSizing: 'border-box', overflowY: 'auto' }}>
      <Flex
        justify="space-between"
        align="flex-start"
        wrap="wrap"
        gap={16}
        style={{ marginBottom: 24 }}
      >
        <div>
          <Space size={10} align="center">
            <VideoCameraOutlined style={{ fontSize: 22, color: token.colorPrimary }} />
            <Typography.Title level={3} style={{ margin: 0 }}>
              {t('pageTitle', { defaultValue: 'Meetings' })}
            </Typography.Title>
          </Space>
          <Typography.Text type="secondary" style={{ display: 'block', marginTop: 4 }}>
            {t('pageSubtitle', {
              defaultValue:
                'Create LiveKit meeting rooms with admin approval and automatic expiration.',
            })}
          </Typography.Text>
        </div>

        <Space size={8}>
          <Button
            icon={<ReloadOutlined spin={isFetching && !isLoading} />}
            onClick={() => void refetch()}
            aria-label={t('refreshButton', { defaultValue: 'Refresh' })}
          >
            {t('refreshButton', { defaultValue: 'Refresh' })}
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateModalOpen(true)}
          >
            {t('createRoomButton', { defaultValue: 'Create Room' })}
          </Button>
        </Space>
      </Flex>

      {!livekitConfigured && !isLoading && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 20 }}
          message={t('livekitConfigBannerTitle', {
            defaultValue: 'LiveKit credentials are not configured yet',
          })}
          description={t('livekitConfigBannerBody', {
            defaultValue:
              'Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET in your .env file and restart the backend to enable live video and audio connections.',
          })}
        />
      )}

      {isLoading ? (
        <Row gutter={[16, 16]}>
          {[1, 2, 3].map(placeholder => (
            <Col xs={24} md={12} xl={8} key={placeholder}>
              <Card>
                <Skeleton active avatar paragraph={{ rows: 3 }} />
              </Card>
            </Col>
          ))}
        </Row>
      ) : isError ? (
        <Result
          status="error"
          title={t('loadErrorTitle', { defaultValue: 'Could not load meeting rooms' })}
          subTitle={t('loadErrorBody', {
            defaultValue: 'Please check your connection and try again.',
          })}
          extra={
            <Button type="primary" icon={<ReloadOutlined />} onClick={() => void refetch()}>
              {t('retryAction', { defaultValue: 'Try Again' })}
            </Button>
          }
        />
      ) : meetings.length === 0 ? (
        <Card
          style={{
            borderRadius: token.borderRadiusLG,
            border: `1px dashed ${token.colorBorder}`,
            padding: '32px 16px',
          }}
        >
          <Empty
            description={
              <Flex vertical gap={4}>
                <Typography.Text strong>
                  {t('emptyStateTitle', { defaultValue: 'No active meeting rooms' })}
                </Typography.Text>
                <Typography.Text type="secondary">
                  {t('emptyStateBody', {
                    defaultValue:
                      'Create a room, choose its duration, and approve teammates when they ask to join.',
                  })}
                </Typography.Text>
              </Flex>
            }
          >
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setCreateModalOpen(true)}
            >
              {t('createRoomButton', { defaultValue: 'Create Room' })}
            </Button>
          </Empty>
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {meetings.map(room => (
            <Col xs={24} md={12} xl={8} key={room.id}>
              <MeetingRoomCard
                meeting={room}
                isJoining={joiningId === room.id}
                onJoin={() => void handleJoinAction(room)}
                onCopyLink={() => void handleCopyRoomLink(room.id)}
                onOpenRequests={() => setDrawerMeeting(room)}
                onDelete={() => void handleDeleteRoom(room.id)}
              />
            </Col>
          ))}
        </Row>
      )}

      <CreateMeetingModal
        open={createModalOpen}
        isSubmitting={isCreating}
        onCancel={() => setCreateModalOpen(false)}
        onSubmit={handleCreateMeeting}
      />

      <AdminJoinRequestsDrawer
        open={Boolean(drawerMeeting)}
        meetingTitle={drawerMeeting?.title ?? ''}
        requests={drawerRequestsRes?.body ?? []}
        isLoading={isDrawerRequestsLoading}
        respondingId={respondingId}
        onClose={() => setDrawerMeeting(null)}
        onRespond={handleDrawerRespond}
      />
    </div>
  );
};

interface MeetingRoomCardProps {
  meeting: IMeetingSummary;
  isJoining: boolean;
  onJoin: () => void;
  onCopyLink: () => void;
  onOpenRequests: () => void;
  onDelete: () => void;
}

const MeetingRoomCard: React.FC<MeetingRoomCardProps> = ({
  meeting,
  isJoining,
  onJoin,
  onCopyLink,
  onOpenRequests,
  onDelete,
}) => {
  const { t } = useTranslation('meetings');
  const { token } = theme.useToken();
  const countdown = useMeetingCountdown(meeting.expires_at);

  const renderActionLabel = () => {
    if (meeting.is_admin || meeting.my_join_status === 'approved') {
      return t('enterRoomButton', { defaultValue: 'Enter Room' });
    }
    if (meeting.my_join_status === 'pending') {
      return t('viewWaitingStatusButton', { defaultValue: 'Waiting Approval...' });
    }
    return t('requestToJoinButton', { defaultValue: 'Request to Join' });
  };

  return (
    <Card
      hoverable
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: token.borderRadiusLG,
        border: `1px solid ${token.colorBorderSecondary}`,
      }}
      styles={{
        body: {
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          flex: 1,
          gap: 16,
        },
      }}
    >
      <div>
        <Flex justify="space-between" align="flex-start" gap={8}>
          <Typography.Title level={5} ellipsis={{ rows: 1 }} style={{ margin: 0, flex: 1 }}>
            {meeting.title}
          </Typography.Title>

          {meeting.is_admin ? (
            <Tag color="gold" icon={<CrownOutlined />} style={{ marginRight: 0 }}>
              {t('roomAdminBadge', { defaultValue: 'Room Admin' })}
            </Tag>
          ) : meeting.my_join_status === 'approved' ? (
            <Tag color="success" style={{ marginRight: 0 }}>
              {t('statusApproved', { defaultValue: 'Approved' })}
            </Tag>
          ) : meeting.my_join_status === 'pending' ? (
            <Tag color="processing" style={{ marginRight: 0 }}>
              {t('statusPending', { defaultValue: 'Pending' })}
            </Tag>
          ) : null}
        </Flex>

        {meeting.description && (
          <Typography.Paragraph
            type="secondary"
            ellipsis={{ rows: 2 }}
            style={{ marginTop: 8, marginBottom: 0, fontSize: 13 }}
          >
            {meeting.description}
          </Typography.Paragraph>
        )}

        <Flex wrap="wrap" gap={8} align="center" style={{ marginTop: 14 }}>
          <Space size={6}>
            <Avatar
              size="small"
              src={meeting.admin_avatar_url || undefined}
              icon={<UserOutlined />}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {meeting.admin_name}
            </Typography.Text>
          </Space>

          <Tag
            icon={<ClockCircleOutlined />}
            color={countdown.isEndingSoon ? 'error' : 'default'}
            style={{ marginRight: 0 }}
          >
            {t('expiresInBadge', {
              time: countdown.formatted,
              defaultValue: 'Ends in {{time}}',
            })}
          </Tag>

          <Tag icon={<TeamOutlined />} style={{ marginRight: 0 }}>
            {t('approvedCountBadge', {
              count: meeting.approved_count,
              defaultValue: '{{count}} approved',
            })}
          </Tag>
        </Flex>
      </div>

      <Flex justify="space-between" align="center" gap={8} wrap="wrap">
        <Button
          type="primary"
          icon={<VideoCameraOutlined />}
          loading={isJoining}
          disabled={countdown.isExpired}
          onClick={onJoin}
        >
          {renderActionLabel()}
        </Button>

        <Space size={6}>
          {meeting.is_admin && (
            <Badge count={meeting.pending_count} size="small">
              <Tooltip
                title={t('manageRequestsTooltip', { defaultValue: 'Approve or decline join requests' })}
              >
                <Button
                  size="small"
                  type={meeting.pending_count > 0 ? 'primary' : 'default'}
                  ghost={meeting.pending_count > 0}
                  icon={<TeamOutlined />}
                  onClick={onOpenRequests}
                  aria-label={t('joinRequestsButton', { defaultValue: 'Join Requests' })}
                />
              </Tooltip>
            </Badge>
          )}

          <Tooltip title={t('copyInviteLinkTooltip', { defaultValue: 'Copy room link' })}>
            <Button
              size="small"
              icon={<LinkOutlined />}
              onClick={onCopyLink}
              aria-label={t('copyLinkButton', { defaultValue: 'Copy Link' })}
            />
          </Tooltip>

          {meeting.is_admin && (
            <Popconfirm
              title={t('endRoomConfirmTitle', { defaultValue: 'End and delete this room?' })}
              description={t('endRoomConfirmBody', {
                defaultValue: 'Everyone will be disconnected immediately.',
              })}
              okText={t('endRoomConfirmOk', { defaultValue: 'End Room' })}
              cancelText={t('cancelButton', { defaultValue: 'Cancel' })}
              okButtonProps={{ danger: true }}
              onConfirm={onDelete}
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                aria-label={t('endRoomButton', { defaultValue: 'End Room' })}
              />
            </Popconfirm>
          )}
        </Space>
      </Flex>
    </Card>
  );
};

export default HomeMeetingsView;
