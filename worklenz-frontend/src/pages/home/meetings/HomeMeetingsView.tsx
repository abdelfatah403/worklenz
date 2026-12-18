import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Avatar, Popconfirm, Skeleton, Tooltip, message } from '@/shared/antd-imports';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CalendarClock,
  Clock,
  Hand,
  Hourglass,
  Link2,
  Lock,
  LogIn,
  Power,
  RefreshCw,
  Users,
  Video,
} from 'lucide-react';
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
  useGetScheduledMeetingsQuery,
  useStartScheduledMeetingMutation,
} from '@/api/meetings/meetings.api.service';
import {
  ICreateMeetingRequest,
  IMeetingJoinResponseSocketPayload,
  IMeetingSummary,
  IMeetingTokenResponse,
} from '@/types/meetings/meetings.types';
import { ActiveMeetingRoom } from './ActiveMeetingRoom';
import { AdminJoinRequestsDrawer } from './AdminJoinRequestsDrawer';
import { useAppSelector } from '@/hooks/useAppSelector';
import '../home-overview.css';
import './meetings.css';
import { useMeetingCountdown } from './meetingTimeUtils';
import { WaitingApprovalCard } from './WaitingApprovalCard';
import { ScheduleMeetingModal } from './ScheduleMeetingModal';
import { ScheduledMeetings } from './ScheduledMeetings';
import { StartMeetingModal } from './StartMeetingModal';
import { PreJoin } from './room/PreJoin';
import type { JoinChoices } from './room/joinChoices';
import { useAuthService } from '@/hooks/useAuth';
import type { IScheduledMeeting } from '@/types/meetings/meetings.types';

export const HomeMeetingsView: React.FC = () => {
  const { t } = useTranslation('meetings');
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const navigate = useNavigate();
  const { meetingId: routeMeetingId } = useParams<{ meetingId?: string }>();
  const { socket } = useSocket();

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [editing, setEditing] = useState<IScheduledMeeting | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const { data: scheduledRes, isLoading: scheduledLoading } = useGetScheduledMeetingsQuery(
    undefined,
    {
      pollingInterval: 60_000,
    }
  );
  const scheduled = scheduledRes?.body ?? [];
  const [startScheduled] = useStartScheduledMeetingMutation();
  const [activeTokenData, setActiveTokenData] = useState<IMeetingTokenResponse | null>(null);
  const [activeMeetingId, setActiveMeetingId] = useState<string | null>(null);
  const [activeMeetingSnapshot, setActiveMeetingSnapshot] = useState<IMeetingSummary | null>(null);
  const [waitingMeetingId, setWaitingMeetingId] = useState<string | null>(null);
  // Not let in yet: the pre-join screen comes first, and "Ask to join" there sends the knock.
  const [askMeetingId, setAskMeetingId] = useState<string | null>(null);
  // What was picked before knocking, used when the host says yes (no second check screen).
  const [knockChoices, setKnockChoices] = useState<{ meetingId: string; choices: JoinChoices } | null>(
    null
  );
  const auth = useAuthService();
  // A room link that could not be opened (no token, request refused): show the list, not "Opening…".
  const [failedRouteId, setFailedRouteId] = useState<string | null>(null);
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
          setFailedRouteId(meeting.id);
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
        setFailedRouteId(meeting.id);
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

      // Not let in yet: check your mic and camera first, then knock from there.
      setAskMeetingId(meeting.id);
      navigate(`/worklenz/home/meetings/${meeting.id}`, { replace: true });
    },
    [enterMeetingWithToken, navigate]
  );

  /** Send the knock (from the pre-join screen, or "Ask again" on the waiting screen). */
  const knock = useCallback(
    async (meeting: IMeetingSummary, choices?: JoinChoices) => {
      if (choices) setKnockChoices({ meetingId: meeting.id, choices });
      try {
        setJoiningId(meeting.id);
        const res = await requestToJoin(meeting.id).unwrap();
        setAskMeetingId(null);
        if (res.body?.status === 'approved') {
          await enterMeetingWithToken(meeting);
        } else {
          setWaitingMeetingId(meeting.id);
          navigate(`/worklenz/home/meetings/${meeting.id}`, { replace: true });
        }
      } catch (err: unknown) {
        const errData = err as { data?: { message?: string; body?: { code?: string } } };
        message.error(
          errData?.data?.body?.code === 'ROOM_LOCKED'
            ? t('roomLockedToast')
            : errData?.data?.message ||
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
    setAskMeetingId(null);
    setKnockChoices(null);
    navigate('/worklenz/home/meetings', { replace: true });
    void refetch();
  }, [activeMeetingId, navigate, refetch, routeMeetingId]);

  const handleCopyRoomLink = async (meetingId: string) => {
    const shareUrl = `${window.location.origin}/worklenz/home/meetings/${meetingId}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      message.success(t('linkCopiedToast', { defaultValue: 'Room link copied to clipboard' }));
    } catch {
      message.error(t('linkCopyFailedToast', { defaultValue: 'Could not copy link' }));
    }
  };

  const handleCreateMeeting = async (values: ICreateMeetingRequest, copyLink = false) => {
    try {
      const res = await createMeeting(values).unwrap();
      if (!res.done || !res.body) {
        message.error(
          res.message ||
            t('roomCreateFailedToast', { defaultValue: 'Failed to create meeting room' })
        );
        return;
      }
      if (copyLink) await handleCopyRoomLink(res.body.id);
      else message.success(t('roomCreatedToast', { defaultValue: 'Meeting room created' }));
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
        ? (meetings.find(m => m.id === activeMeetingId) ??
          (directMeeting?.id === activeMeetingId ? directMeeting : null) ??
          activeMeetingSnapshot)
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
        initialChoices={knockChoices?.meetingId === activeMeeting.id ? knockChoices.choices : null}
      />
    );
  }

  // Not let in yet: the check screen first, with "Ask to join".
  const askMeeting = askMeetingId
    ? (meetings.find(m => m.id === askMeetingId) ??
      (directMeeting?.id === askMeetingId ? directMeeting : null))
    : null;
  if (askMeeting && !waitingMeeting) {
    const me = auth.getCurrentSession();
    return (
      <PreJoin
        mode="ask"
        busy={isRequestingJoin}
        title={askMeeting.title}
        hostLine={t('hostedBy', { name: askMeeting.admin_name })}
        userName={me?.name || me?.email || ''}
        userKey={me?.id || ''}
        avatarUrl={me?.avatar_url}
        expiresAt={askMeeting.expires_at}
        approvedCount={askMeeting.approved_count}
        onJoin={choices => void knock(askMeeting, choices)}
        onBack={handleLeaveRoom}
      />
    );
  }

  // Opening a room link: a dark "Opening the room…" screen while the room and its token load,
  // instead of flashing the meetings list first.
  const routeRoomMissing =
    !!routeMeetingId &&
    !isLoading &&
    !isLoadingDirectMeeting &&
    !meetings.some(m => m.id === routeMeetingId) &&
    !directMeeting;
  if (
    routeMeetingId &&
    !activeTokenData &&
    !waitingMeeting &&
    failedRouteId !== routeMeetingId &&
    !routeRoomMissing
  ) {
    return (
      <div className="room room-opening" role="status" aria-live="polite">
        <button type="button" className="room__pill room-opening__back" onClick={handleLeaveRoom}>
          <ArrowLeft size={16} /> {t('backToMeetingsButton', { defaultValue: 'Back to Rooms' })}
        </button>
        <span className="room-opening__spin" aria-hidden />
        <b>{directMeeting?.title ?? meetings.find(m => m.id === routeMeetingId)?.title ?? ''}</b>
        <span>{t('openingRoom')}</span>
      </div>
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
          void knock(waitingMeeting);
        }}
      />
    );
  }

  // 3. Rooms Directory View
  const handleStartScheduled = async (meeting: IScheduledMeeting) => {
    setStartingId(meeting.id);
    try {
      const res = await startScheduled(meeting.id).unwrap();
      if (!res.done || !res.body) throw new Error(res.message);
      await enterMeetingWithToken(res.body);
    } catch {
      message.error(t('roomCreateFailedToast', { defaultValue: 'Failed to create meeting room' }));
    } finally {
      setStartingId(null);
    }
  };

  // No live rooms and nothing planned: one welcome panel instead of two empty columns.
  const nothingYet =
    !isLoading && !isError && !scheduledLoading && meetings.length === 0 && scheduled.length === 0;

  return (
    <div className={`home-page meet${themeMode === 'dark' ? ' home-page--dark' : ''}`}>
      <header className="meet__head">
        <div>
          <h1 className="meet__title">{t('pageTitle', { defaultValue: 'Meetings' })}</h1>
          <p className="meet__sub">
            {meetings.length ? (
              <span className="meet__live">
                <i /> {t('liveCount', { count: meetings.length })}
              </span>
            ) : null}
            {meetings.length ? ' · ' : ''}
            {scheduled.length ? `${t('scheduledCount', { count: scheduled.length })} · ` : ''}
            {t('autoCloseNote')}
          </p>
        </div>
        <div className="meet__head-acts">
          <button type="button" className="meet__btn" onClick={() => setScheduleOpen(true)}>
            <CalendarClock size={15} /> {t('scheduleButton')}
          </button>
          <button type="button" className="meet__btn is-primary" onClick={() => setStartOpen(true)}>
            <Video size={15} /> {t('startMeetingButton')}
          </button>
        </div>
      </header>

      {!livekitConfigured && !isLoading && (
        <Alert
          type="warning"
          showIcon
          className="meet__alert"
          message={t('livekitConfigBannerTitle', {
            defaultValue: 'LiveKit credentials are not configured yet',
          })}
          description={t('livekitConfigBannerBody', {
            defaultValue:
              'Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET in your .env file and restart the backend to enable live video and audio connections.',
          })}
        />
      )}

      {nothingYet ? (
        <>
          <div className="home-panel meet__welcome">
            <div>
              <h2>{t('welcomeTitle')}</h2>
              <p>{t('welcomeBody')}</p>
            </div>
            <div className="meet__welcome-tiles">
              <button
                type="button"
                className="meet__tile is-primary"
                onClick={() => setStartOpen(true)}
              >
                <span className="meet__tile-icon">
                  <Video size={20} />
                </span>
                <b>{t('welcomeStartTitle')}</b>
                <span>{t('welcomeStartBody')}</span>
                <span className="meet__tile-go">
                  {t('startMeetingButton')} <ArrowRight size={14} />
                </span>
              </button>
              <button type="button" className="meet__tile" onClick={() => setScheduleOpen(true)}>
                <span className="meet__tile-icon">
                  <CalendarClock size={20} />
                </span>
                <b>{t('welcomePlanTitle')}</b>
                <span>{t('welcomePlanBody')}</span>
                <span className="meet__tile-go">
                  {t('scheduleButton')} <ArrowRight size={14} />
                </span>
              </button>
            </div>
          </div>
          <div className="meet__tips">
            {WELCOME_TIPS.map(({ key, Icon }) => (
              <div key={key} className="home-panel meet__tip">
                <span className="meet__tip-icon">
                  <Icon size={16} />
                </span>
                <div>
                  <b>{t(`${key}Title`)}</b>
                  <span>{t(`${key}Body`)}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="meet__cols">
          <section className="meet__col" aria-labelledby="meet-live-title">
            <div className="meet__section" id="meet-live-title">
              <i /> {t('liveNow')} <em>{meetings.length}</em>
            </div>
            {isLoading ? (
              <div className="meet__grid">
                {[1, 2].map(placeholder => (
                  <div key={placeholder} className="home-panel meet__room">
                    <Skeleton active avatar paragraph={{ rows: 3 }} />
                  </div>
                ))}
              </div>
            ) : isError ? (
              <div className="home-panel meet__empty is-small">
                <h2>{t('loadErrorTitle', { defaultValue: 'Could not load meeting rooms' })}</h2>
                <p>
                  {t('loadErrorBody', {
                    defaultValue: 'Please check your connection and try again.',
                  })}
                </p>
                <button type="button" className="meet__btn" onClick={() => void refetch()}>
                  <RefreshCw size={15} /> {t('retryAction', { defaultValue: 'Try Again' })}
                </button>
              </div>
            ) : meetings.length === 0 ? (
              <div className="meet__none">
                <span className="meet__empty-icon">
                  <Video size={24} />
                </span>
                <div>
                  <b>{t('emptyStateTitle', { defaultValue: 'No active meeting rooms' })}</b>
                  <p>{t('noLiveHint')}</p>
                </div>
                <button
                  type="button"
                  className="meet__btn is-primary"
                  onClick={() => setStartOpen(true)}
                >
                  <Video size={15} /> {t('startMeetingButton')}
                </button>
              </div>
            ) : (
              <div className="meet__grid">
                {[...meetings]
                  .sort(
                    (a, b) =>
                      Number(b.is_admin) - Number(a.is_admin) ||
                      a.expires_at.localeCompare(b.expires_at)
                  )
                  .map(room => (
                    <MeetingRoomCard
                      key={room.id}
                      meeting={room}
                      isJoining={joiningId === room.id}
                      onJoin={() => void handleJoinAction(room)}
                      onCopyLink={() => void handleCopyRoomLink(room.id)}
                      onOpenRequests={() => setDrawerMeeting(room)}
                      onDelete={() => void handleDeleteRoom(room.id)}
                    />
                  ))}
              </div>
            )}
          </section>

          <section className="meet__col meet__col--side" aria-labelledby="meet-next-title">
            <div className="meet__section is-plain" id="meet-next-title">
              {t('comingUp')} <em>{scheduled.length}</em>
              <button
                type="button"
                className="meet__section-link"
                onClick={() => navigate('/worklenz/home/calendar')}
              >
                {t('openCalendar')} <ArrowRight size={13} />
              </button>
            </div>
            <ScheduledMeetings
              meetings={scheduled}
              loading={scheduledLoading}
              startingId={startingId}
              onStart={m => void handleStartScheduled(m)}
              onJoin={roomId => navigate(`/worklenz/home/meetings/${roomId}`)}
              onEdit={m => setEditing(m)}
              onSchedule={() => setScheduleOpen(true)}
            />
          </section>
        </div>
      )}

      <StartMeetingModal
        open={startOpen}
        starting={isCreating}
        onStart={(title, minutes, copyLink) =>
          void handleCreateMeeting({ title, durationMinutes: minutes }, copyLink).then(() =>
            setStartOpen(false)
          )
        }
        onClose={() => setStartOpen(false)}
      />

      <ScheduleMeetingModal
        open={scheduleOpen || !!editing}
        meeting={editing}
        onClose={() => {
          setScheduleOpen(false);
          setEditing(null);
        }}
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

const WELCOME_TIPS = [
  { key: 'tipWho', Icon: Users },
  { key: 'tipRemind', Icon: Bell },
  { key: 'tipClean', Icon: Clock },
] as const;

const ROOM_COLORS = ['#1677ff', '#13a8a8', '#722ed1', '#fa8c16', '#eb2f96', '#2f54eb'];

/** A steady colour per room, from its id. */
const roomColor = (id: string) => {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return ROOM_COLORS[Math.abs(hash) % ROOM_COLORS.length];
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
  const countdown = useMeetingCountdown(meeting.expires_at);
  const totalSeconds = Math.max(1, (meeting.duration_minutes || 60) * 60);
  const leftShare = Math.min(1, countdown.remainingSeconds / totalSeconds);
  const late = leftShare <= 0.25;
  const firstName = (meeting.admin_name || '').split(' ')[0];
  const status = meeting.is_admin ? 'admin' : meeting.my_join_status;
  const lengthLabel =
    meeting.duration_minutes % 60 === 0
      ? t('roomLengthHours', { count: meeting.duration_minutes / 60 })
      : t('roomLengthMinutes', { count: meeting.duration_minutes });

  let action: React.ReactNode;
  if (status === 'admin' || status === 'approved') {
    action = (
      <button
        type="button"
        className="meet__join"
        disabled={isJoining || countdown.isExpired}
        onClick={onJoin}
      >
        <LogIn size={16} /> {t('enterRoomButton', { defaultValue: 'Enter Room' })}
      </button>
    );
  } else if (status === 'pending') {
    action = (
      <button type="button" className="meet__join is-waiting" onClick={onJoin}>
        <Hourglass size={15} /> {t('waitingForHost', { name: firstName })}
      </button>
    );
  } else if (status === 'rejected') {
    action = (
      <button type="button" className="meet__join is-declined" onClick={onJoin}>
        {t('declinedAskAgain')}
      </button>
    );
  } else if (meeting.locked) {
    action = (
      <button type="button" className="meet__join is-locked" disabled>
        <Lock size={15} /> {t('roomLocked')}
      </button>
    );
  } else {
    action = (
      <button
        type="button"
        className="meet__join is-ask"
        disabled={isJoining || countdown.isExpired}
        onClick={onJoin}
      >
        <Hand size={15} /> {t('askToJoin')}
      </button>
    );
  }

  return (
    <div className={`home-panel meet__room${meeting.is_admin ? ' is-mine' : ''}`}>
      <div className="meet__room-top">
        <span className="meet__room-icon" style={{ background: roomColor(meeting.id) }} aria-hidden>
          <Video size={18} />
        </span>
        <div className="meet__room-what">
          <div className="meet__room-title" title={meeting.title}>
            {meeting.title}
          </div>
          {meeting.description ? (
            <div className="meet__room-desc">{meeting.description}</div>
          ) : null}
        </div>
        {meeting.locked ? (
          <span className="meet__badge is-locked" title={t('roomLocked')}>
            <Lock size={11} /> {t('lockedBadge')}
          </span>
        ) : null}
        {meeting.is_admin ? (
          <span className="meet__badge is-mine">{t('yourRoom')}</span>
        ) : status === 'pending' ? (
          <span className="meet__badge is-waiting">
            {t('statusPending', { defaultValue: 'Pending' })}
          </span>
        ) : status === 'approved' ? (
          <span className="meet__badge is-in">
            {t('statusApproved', { defaultValue: 'Approved' })}
          </span>
        ) : null}
      </div>

      <div className="meet__host">
        <Avatar size={24} src={meeting.admin_avatar_url || undefined}>
          {(meeting.admin_name || '?').charAt(0).toUpperCase()}
        </Avatar>
        <span>
          {meeting.is_admin ? t('hostedByYou') : t('hostedBy', { name: meeting.admin_name })}
          {meeting.approved_count > 0
            ? ` · ${t('letInCount', { count: meeting.approved_count })}`
            : null}
        </span>
      </div>

      <div className="meet__time">
        <div className="meet__time-row">
          <span>
            {t('endsIn')} <b>{countdown.formatted}</b>
          </span>
          <span>{lengthLabel}</span>
        </div>
        <div
          className="meet__track"
          role="progressbar"
          aria-label={t('timeLeft')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(leftShare * 100)}
        >
          <i className={late ? 'is-late' : ''} style={{ width: `${leftShare * 100}%` }} />
        </div>
      </div>

      <div className="meet__acts">
        {action}
        {meeting.is_admin ? (
          <Tooltip
            title={t('manageRequestsTooltip', { defaultValue: 'Approve or decline join requests' })}
          >
            <button
              type="button"
              className={`meet__sq${meeting.pending_count ? ' has-requests' : ''}`}
              onClick={onOpenRequests}
              aria-label={t('joinRequestsButton', { defaultValue: 'Join Requests' })}
            >
              <Users size={16} />
              {meeting.pending_count ? (
                <span className="meet__count">{meeting.pending_count}</span>
              ) : null}
            </button>
          </Tooltip>
        ) : null}
        <Tooltip title={t('copyInviteLinkTooltip', { defaultValue: 'Copy room link' })}>
          <button
            type="button"
            className="meet__sq"
            onClick={onCopyLink}
            aria-label={t('copyLinkButton', { defaultValue: 'Copy Link' })}
          >
            <Link2 size={16} />
          </button>
        </Tooltip>
        {meeting.is_admin ? (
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
            <button
              type="button"
              className="meet__sq is-danger"
              aria-label={t('endRoomButton', { defaultValue: 'End Room' })}
            >
              <Power size={16} />
            </button>
          </Popconfirm>
        ) : null}
      </div>
    </div>
  );
};

export default HomeMeetingsView;
