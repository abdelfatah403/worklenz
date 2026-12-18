import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  useChat,
  useConnectionQualityIndicator,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
} from '@livekit/components-react';
import { ConnectionQuality, ConnectionState } from 'livekit-client';
import { ArrowLeft, Link2 } from 'lucide-react';
import { ConfigProvider, message } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { useSocket } from '@/socket/socketContext';
import {
  useDeleteMeetingMutation,
  useGetJoinRequestsQuery,
  useMuteAllParticipantsMutation,
  useRespondToJoinRequestMutation,
  useSetMeetingLockedMutation,
  useSetMeetingWaitingNoteMutation,
  useSetRoomSettingsMutation,
  useExtendMeetingMutation,
} from '@/api/meetings/meetings.api.service';
import {
  IMeetingJoinRequestItem,
  IMeetingLifecycleSocketPayload,
  IMeetingParticipantRemovedSocketPayload,
  IMeetingSummary,
  IMeetingTokenResponse,
  type IRoomSettings,
} from '@/types/meetings/meetings.types';
import { useMeetingCountdown, useMeetingMinutes, type IMeetingMinutes } from './meetingTimeUtils';
import { RoomStage } from './room/RoomStage';
import { RoomDock } from './room/RoomDock';
import { RoomSidePanel } from './room/RoomSidePanel';
import { RoomViewProvider } from './room/RoomViewContext';
import { RoomPrefsProvider, useRoomPrefs } from './room/RoomPrefs';
import { RoomSettingsWindow } from './room/RoomSettingsWindow';
import type { HostControls } from './room/MeetingSettings';
import { playChime } from './room/deviceHelpers';
import { PreJoin } from './room/PreJoin';
import { micConstraints, type JoinChoices } from './room/joinChoices';
import { displayName, initials, parseParticipantMetadata, personColor, resolveUserId } from './room/participantInfo';
import './room/meeting-room.css';

interface ActiveMeetingRoomProps {
  meeting: IMeetingSummary;
  tokenData: IMeetingTokenResponse;
  onLeave: () => void;
  /** Picked on the pre-join screen before knocking: skip the second check and go straight in. */
  initialChoices?: JoinChoices | null;
}

/** The call. Memoised so updates on the meetings page behind it don't redraw the whole call. */
export const ActiveMeetingRoom: React.FC<ActiveMeetingRoomProps> = React.memo(function ActiveMeetingRoom({
  meeting,
  tokenData,
  onLeave,
  initialChoices,
}) {
  const { t } = useTranslation('meetings');
  const { socket } = useSocket();
  // The room's own end time wins: the host can give it more time after the token was made.
  const expiresAt = meeting.expires_at || tokenData.expiresAt;
  // Minute-level only: the seconds tick inside the small clock, not across the whole call.
  const countdown = useMeetingMinutes(expiresAt);

  const [respondingId, setRespondingId] = useState<string | null>(null);
  const auth = useAuthService();
  // Null until the pre-join screen is done; then the room connects with these choices.
  const [joinChoices, setJoinChoices] = useState<JoinChoices | null>(initialChoices ?? null);
  // LiveKitRoom builds its connection from these; they must not change on every render.
  const roomSetup = React.useMemo(() => {
    if (!joinChoices) return null;
    return {
      video: joinChoices.camOn ? { deviceId: joinChoices.videoDeviceId || undefined } : false,
      audio: joinChoices.micOn ? micConstraints(joinChoices) : false,
      options: {
        audioCaptureDefaults: micConstraints(joinChoices),
        videoCaptureDefaults: { deviceId: joinChoices.videoDeviceId || undefined },
        audioOutput: joinChoices.outputDeviceId ? { deviceId: joinChoices.outputDeviceId } : undefined,
      },
    };
  }, [joinChoices]);
  const hasConnectedRef = React.useRef(false);
  const hasLeftRef = React.useRef(false);

  const triggerLeave = React.useCallback(() => {
    if (hasLeftRef.current) return;
    hasLeftRef.current = true;
    hasConnectedRef.current = false;
    onLeave();
  }, [onLeave]);

  const { data: requestsRes } = useGetJoinRequestsQuery(meeting.id, {
    skip: !tokenData.isAdmin,
    pollingInterval: tokenData.isAdmin ? 5000 : 0,
    // Only the data: a poll that finds nothing new doesn't redraw the call.
    selectFromResult: ({ data }) => ({ data }),
  });

  const [respondToJoinRequest] = useRespondToJoinRequestMutation();
  const [deleteMeeting, { isLoading: isDeleting }] = useDeleteMeetingMutation();
  const [muteAllParticipants, { isLoading: isMutingAll }] = useMuteAllParticipantsMutation();
  const [setMeetingLocked] = useSetMeetingLockedMutation();
  const [setMeetingWaitingNote] = useSetMeetingWaitingNoteMutation();
  const [setRoomSettingsMutation] = useSetRoomSettingsMutation();
  const [extendMeeting, { isLoading: isExtending }] = useExtendMeetingMutation();
  // The host's switches, shown changed straight away and refreshed from the room list.
  const settingsFromRoom = (): IRoomSettings => ({
    team_auto_admit: !!meeting.team_auto_admit,
    allow_unmute: meeting.allow_unmute !== false,
    allow_screen_share: meeting.allow_screen_share !== false,
    allow_chat: meeting.allow_chat !== false,
  });
  const [roomSettings, setRoomSettings] = useState<IRoomSettings>(settingsFromRoom);
  const roomKey = `${meeting.team_auto_admit}|${meeting.allow_unmute}|${meeting.allow_screen_share}|${meeting.allow_chat}`;
  const [settingsSyncedFrom, setSettingsSyncedFrom] = useState(roomKey);
  if (settingsSyncedFrom !== roomKey) {
    setSettingsSyncedFrom(roomKey);
    setRoomSettings(settingsFromRoom());
  }
  // The list refreshes these from the server; show the host's change straight away.
  const [locked, setLocked] = useState(!!meeting.locked);
  const [waitingNote, setWaitingNote] = useState<string | null>(meeting.waiting_note ?? null);
  const [syncedFrom, setSyncedFrom] = useState({ locked: meeting.locked, note: meeting.waiting_note });
  if (syncedFrom.locked !== meeting.locked || syncedFrom.note !== meeting.waiting_note) {
    setSyncedFrom({ locked: meeting.locked, note: meeting.waiting_note });
    setLocked(!!meeting.locked);
    setWaitingNote(meeting.waiting_note ?? null);
  }

  const handleToggleLock = async () => {
    const next = !locked;
    setLocked(next);
    try {
      await setMeetingLocked({ meetingId: meeting.id, locked: next }).unwrap();
      message.success(next ? t('roomLockedDone') : t('roomUnlockedDone'));
    } catch {
      setLocked(!next);
      message.error(t('participantActionFailed'));
    }
  };

  const handleSetNote = async (note: string | null) => {
    const before = waitingNote;
    setWaitingNote(note);
    try {
      await setMeetingWaitingNote({ meetingId: meeting.id, note }).unwrap();
      message.success(note ? t('noteSentDone') : t('noteCleared'));
    } catch {
      setWaitingNote(before);
      message.error(t('participantActionFailed'));
    }
  };

  const handleSetting = async (key: keyof IRoomSettings, value: boolean) => {
    const before = roomSettings;
    setRoomSettings({ ...before, [key]: value });
    try {
      await setRoomSettingsMutation({ meetingId: meeting.id, settings: { [key]: value } }).unwrap();
    } catch {
      setRoomSettings(before);
      message.error(t('participantActionFailed'));
    }
  };

  const handleExtend = async () => {
    try {
      await extendMeeting({ meetingId: meeting.id, minutes: 30 }).unwrap();
      message.success(t('extendedDone'));
    } catch (error) {
      const code = (error as { data?: { message?: string } })?.data?.message;
      message.error(code?.includes('at most') ? t('extendLimit') : t('participantActionFailed'));
    }
  };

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

  if (!joinChoices || !roomSetup) {
    const me = auth.getCurrentSession();
    return (
      <PreJoin
        title={meeting.title}
        hostLine={tokenData.isAdmin ? t('hostedByYou') : t('hostedBy', { name: meeting.admin_name })}
        userName={me?.name || me?.email || ''}
        userKey={me?.id || ''}
        avatarUrl={me?.avatar_url}
        expiresAt={meeting.expires_at || tokenData.expiresAt}
        approvedCount={meeting.approved_count}
        onJoin={setJoinChoices}
        onBack={triggerLeave}
      />
    );
  }

  return (
    <LiveKitRoom
      serverUrl={tokenData.wsUrl}
      token={tokenData.token}
      connect={true}
      video={roomSetup.video}
      audio={roomSetup.audio}
      options={roomSetup.options}
      className="room"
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
      <RoomAudioRenderer />
      {/* Menus, dialogs and tooltips open inside the room, so they still show in full screen. */}
      <ConfigProvider getPopupContainer={() => (document.querySelector('.room') as HTMLElement | null) ?? document.body}>
      <RoomViewProvider meetingId={meeting.id} isAdmin={tokenData.isAdmin}>
      <RoomPrefsProvider isAdmin={tokenData.isAdmin} roomAllowsUnmute={roomSettings.allow_unmute}>
      <RoomBody
        meeting={meeting}
        isAdmin={tokenData.isAdmin}
        countdown={countdown}
        expiresAt={expiresAt}
        requests={allRequests}
        pendingCount={pendingRequests.length}
        respondingId={respondingId}
        isEnding={isDeleting}
        onLeave={triggerLeave}
        onCopyLink={() => void handleCopyInviteLink()}
        onRespond={(id, action) => void handleRespond(id, action)}
        onEndForAll={() => void handleEndAndDelete()}
        hostControls={
          tokenData.isAdmin
            ? {
                locked,
                onToggleLock: () => void handleToggleLock(),
                note: waitingNote,
                onSetNote: note => void handleSetNote(note),
                settings: roomSettings,
                onSetting: (key, value) => void handleSetting(key, value),
                minutesLeft: countdown.minutesLeft,
                onExtend: () => void handleExtend(),
                extending: isExtending,
                onMuteAll: () => void handleMuteAll(),
                isMutingAll,
                onEndForAll: () => void handleEndAndDelete(),
                isEnding: isDeleting,
              }
            : undefined
        }
      />
      </RoomPrefsProvider>
      </RoomViewProvider>
      </ConfigProvider>
    </LiveKitRoom>
  );
});

type Panel = 'people' | 'chat' | null;

interface RoomBodyProps {
  meeting: IMeetingSummary;
  isAdmin: boolean;
  countdown: IMeetingMinutes;
  expiresAt: string;
  requests: IMeetingJoinRequestItem[];
  pendingCount: number;
  respondingId: string | null;
  isEnding: boolean;
  onLeave: () => void;
  onCopyLink: () => void;
  onRespond: (requestId: string, action: 'approve' | 'reject') => void;
  onEndForAll: () => void;
  /** Only for the host: the Host controls tab in settings. */
  hostControls?: HostControls;
}

const WIDE = 1100;

/** Everything inside the call; lives in <LiveKitRoom> so the LiveKit hooks work. */
const RoomBody: React.FC<RoomBodyProps> = ({
  meeting,
  isAdmin,
  countdown,
  expiresAt,
  requests,
  pendingCount,
  respondingId,
  isEnding,
  onLeave,
  onCopyLink,
  onRespond,
  onEndForAll,
  hostControls,
}) => {
  const { t } = useTranslation('meetings');
  const prefs = useRoomPrefs();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const participants = useParticipants();
  const { chatMessages: allChat, send, isSending } = useChat();
  // With chat off, only the host's messages (and what was said before) are shown.
  const allowChat = meeting.allow_chat !== false;
  const [chatOffAt, setChatOffAt] = useState(() => (allowChat ? 0 : Date.now()));
  const [lastAllowChat, setLastAllowChat] = useState(allowChat);
  if (lastAllowChat !== allowChat) {
    setLastAllowChat(allowChat);
    if (!allowChat) setChatOffAt(Date.now());
  }
  const chatMessages = allowChat
    ? allChat
    : allChat.filter(
        msg =>
          msg.timestamp < chatOffAt ||
          !msg.from ||
          parseParticipantMetadata(msg.from).isAdmin
      );
  const { localParticipant } = useLocalParticipant();
  const { quality: myQuality } = useConnectionQualityIndicator({ participant: localParticipant });
  const connection = useConnectionState();
  const [panel, setPanel] = useState<Panel>(() => (typeof window !== 'undefined' && window.innerWidth >= WIDE ? 'people' : null));
  const [seenChat, setSeenChat] = useState(0);

  // Messages that came in while the chat wasn't open; counted when the chat opens or closes.
  const openPanel = (next: Panel) => {
    if (panel === 'chat' || next === 'chat') setSeenChat(chatMessages.length);
    setPanel(next);
  };
  const unread = panel === 'chat' ? 0 : Math.max(0, chatMessages.length - seenChat);

  // A new join request opens People so the host sees it (during render, not in an effect).
  const [lastPending, setLastPending] = useState(pendingCount);
  if (pendingCount !== lastPending) {
    setLastPending(pendingCount);
    if (isAdmin && pendingCount > lastPending && panel !== 'people') {
      if (panel === 'chat') setSeenChat(chatMessages.length);
      setPanel('people');
    }
  }

  // A soft chime when someone joins, or (for the host) knocks; the choice is in settings.
  const knownPeople = useRef(participants.length);
  const knownKnocks = useRef(pendingCount);
  useEffect(() => {
    const joined = participants.length > knownPeople.current;
    const knocked = isAdmin && pendingCount > knownKnocks.current;
    knownPeople.current = participants.length;
    knownKnocks.current = pendingCount;
    if ((joined || knocked) && prefs.chime) playChime();
  }, [participants.length, pendingCount, isAdmin, prefs.chime]);

  const shown = participants.slice(0, 4);

  return (
    <div className={`room__shell${panel ? ' has-panel' : ''}${themeMode === 'dark' ? ' is-dark' : ''}`}>
      <header className="room__top">
        <button type="button" className="room__pill" onClick={onLeave}>
          <ArrowLeft size={16} /> {t('leaveButton')}
        </button>
        <div className="room__title">
          <div className="room__name" title={meeting.title}>
            {meeting.title}
          </div>
          <div className="room__host">
            {meeting.is_admin || isAdmin ? t('hostedByYou') : t('hostedBy', { name: meeting.admin_name })}
          </div>
        </div>
        <span className="room__live">
          <i /> {t('liveBadge')}
        </span>
        <RoomClock expiresAt={expiresAt} durationMinutes={meeting.duration_minutes} />
        <span className="room__spacer" />
        <button type="button" className="room__pill" onClick={onCopyLink}>
          <Link2 size={16} /> <span className="room__hide-sm">{t('copyLinkButton', { defaultValue: 'Copy Link' })}</span>
        </button>
        <button type="button" className="room__pill" onClick={() => openPanel(panel === 'people' ? null : 'people')} aria-label={t('peopleTab')}>
          <span className="room__stack">
            {shown.map(p => {
              const md = parseParticipantMetadata(p);
              const name = displayName(p, md);
              return (
                <span key={p.identity} style={{ background: personColor(resolveUserId(p, md)) }}>
                  {md.avatarUrl ? <img src={md.avatarUrl} alt="" /> : initials(name)}
                </span>
              );
            })}
          </span>
          <span className="room__hide-sm">{t('hereCount', { count: participants.length })}</span>
        </button>
      </header>

      {connection === ConnectionState.Reconnecting ? (
        <div className="room__warn is-bad" role="status">{t('reconnecting')}</div>
      ) : myQuality === ConnectionQuality.Poor || myQuality === ConnectionQuality.Lost ? (
        <div className="room__warn is-bad" role="status">{t('poorConnection')}</div>
      ) : null}
      {countdown.isEndingSoon ? <div className="room__warn">{t('endingSoon')}</div> : null}

      <div className="room__main">
        <div className="room__center">
          <RoomStage />
          <StartAudio label={t('startAudio')} className="room__start-audio" />
          <RoomDock
            panel={panel}
            unreadChat={unread}
            pendingCount={isAdmin ? pendingCount : 0}
            onPanel={openPanel}
            onLeave={onLeave}
            onSettings={() => setSettingsOpen(true)}
          />
        </div>
        {panel ? (
          <RoomSidePanel
            panel={panel}
            isAdmin={isAdmin}
            requests={requests}
            respondingId={respondingId}
            isEnding={isEnding}
            chatMessages={chatMessages}
            allowChat={allowChat}
            isSending={isSending}
            onSend={text => send(text)}
            onPanel={openPanel}
            onRespond={onRespond}
            onEndForAll={onEndForAll}
          />
        ) : null}
      </div>
      <RoomSettingsWindow open={settingsOpen} onClose={() => setSettingsOpen(false)} host={hostControls} />
    </div>
  );
};

/** The ticking clock in the top bar: the only part of the call that redraws every second. */
const RoomClock: React.FC<{ expiresAt: string; durationMinutes: number }> = ({ expiresAt, durationMinutes }) => {
  const { t } = useTranslation('meetings');
  const countdown = useMeetingCountdown(expiresAt);
  const total = Math.max(1, (durationMinutes || 60) * 60);
  const leftShare = Math.min(1, countdown.remainingSeconds / total);
  return (
    <span className={`room__timer${countdown.isEndingSoon ? ' is-late' : ''}`} role="timer" aria-label={t('timeLeft')}>
      <span className="room__ring" style={{ '--left': `${leftShare * 360}deg` } as React.CSSProperties}>
        <i />
      </span>
      {t('timeLeftShort', { time: countdown.formatted })}
    </span>
  );
};
