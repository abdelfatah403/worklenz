import React from 'react';
import { useTranslation } from 'react-i18next';
import { useIsMuted, type TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { Track, type Participant } from 'livekit-client';
import {
  Expand,
  Hand,
  HandMetal,
  Mic,
  MicOff,
  MonitorX,
  Pin,
  PinOff,
  Sparkles,
  UserX,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';

import { message } from '@/shared/antd-imports';
import type { MenuProps } from 'antd';
import {
  useAllowParticipantMicMutation,
  useMuteMeetingParticipantMutation,
  useRemoveMeetingParticipantMutation,
} from '@/api/meetings/meetings.api.service';
import { displayName, parseParticipantMetadata, resolveUserId } from './participantInfo';
import { useRoomView } from './RoomViewContext';
import { MIC_SOURCE, mayPublish, useRoomPrefs } from './RoomPrefs';

/**
 * What you can do to someone in the call, for right-click on their tile or their row in People:
 * everyone can pin, go full screen and silence a person for themselves; the host can also spotlight
 * for everyone, turn off their mic, camera or screen share, ask them to unmute, and remove them.
 */
export function useParticipantMenu(participant: Participant, onFullscreen?: () => void): MenuProps {
  const { t } = useTranslation('meetings');
  const view = useRoomView();
  const [muteParticipant] = useMuteMeetingParticipantMutation();
  const [removeParticipant] = useRemoveMeetingParticipantMutation();
  const [allowMic] = useAllowParticipantMicMutation();
  const prefs = useRoomPrefs();

  const metadata = parseParticipantMetadata(participant);
  const name = displayName(participant, metadata);
  const userId = resolveUserId(participant, metadata);
  const micMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
  } as TrackReferenceOrPlaceholder);
  const camOff = useIsMuted({
    participant,
    source: Track.Source.Camera,
  } as TrackReferenceOrPlaceholder);
  const sharing =
    !!participant.getTrackPublication(Track.Source.ScreenShare) &&
    !participant.getTrackPublication(Track.Source.ScreenShare)?.isMuted;

  const remote = !participant.isLocal;
  const hostOverOthers = view.isAdmin && remote && !metadata.isAdmin;
  const pinned = view.localPin === participant.identity;
  const spotlit = view.spotlight === participant.identity;
  const silenced = view.silenced.has(participant.identity);

  // With "people can unmute themselves" off, the host lets one person talk (and can take it back).
  const theyMayTalk = mayPublish(participant, MIC_SOURCE);
  const setTalk = async (allow: boolean) => {
    try {
      const res = await allowMic({ meetingId: view.meetingId, userId, allow }).unwrap();
      if (!res.done) throw new Error();
      message.success(allow ? t('canTalkNowFor', { name }) : t('cannotTalkFor', { name }));
    } catch {
      message.error(t('participantActionFailed'));
    }
  };

  const turnOff = async (source: 'microphone' | 'camera' | 'screen', done: string) => {
    try {
      const res = await muteParticipant({ meetingId: view.meetingId, userId, source }).unwrap();
      if (!res.done) throw new Error();
      message.success(done);
    } catch {
      message.error(t('participantActionFailed'));
    }
  };

  const confirmRemove = () =>
    view.modal.confirm({
      title: t('removeParticipantConfirmTitle', {
        name,
        defaultValue: 'Remove {{name}} from the room?',
      }),
      content: t('removeParticipantConfirmBody', {
        defaultValue: 'They will be disconnected and must ask to join again.',
      }),
      okText: t('removeParticipantConfirmOk', { defaultValue: 'Remove' }),
      cancelText: t('cancelButton', { defaultValue: 'Cancel' }),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await removeParticipant({ meetingId: view.meetingId, userId }).unwrap();
          message.success(
            t('participantRemovedToast', { defaultValue: 'Participant removed from the room' })
          );
        } catch {
          message.error(
            t('participantRemoveErrorToast', { defaultValue: 'Failed to remove participant' })
          );
        }
      },
    });

  const items: NonNullable<MenuProps['items']> = [
    {
      key: 'pin',
      icon: pinned ? <PinOff size={14} /> : <Pin size={14} />,
      label: pinned ? t('unpinForMe') : t('pinForMe'),
    },
  ];
  if (view.isAdmin) {
    items.push({
      key: 'spotlight',
      icon: <Sparkles size={14} />,
      label: spotlit ? t('stopSpotlight') : t('spotlightForEveryone'),
    });
  }
  if (onFullscreen)
    items.push({ key: 'fullscreen', icon: <Expand size={14} />, label: t('fullScreen') });
  if (remote) {
    items.push({
      key: 'silence',
      icon: silenced ? <Volume2 size={14} /> : <VolumeX size={14} />,
      label: silenced ? t('unsilenceForMe') : t('silenceForMe'),
    });
  }
  if (view.isAdmin && remote && view.hands.has(participant.identity)) {
    items.push({ key: 'lower-hand', icon: <HandMetal size={14} />, label: t('lowerHand') });
  }
  if (hostOverOthers) {
    items.push({ type: 'divider' });
    if (!theyMayTalk) {
      items.push({ key: 'allow-talk', icon: <Mic size={14} />, label: t('letThemTalk') });
    } else {
      items.push(
        micMuted
          ? { key: 'ask-unmute', icon: <Hand size={14} />, label: t('askToUnmute') }
          : { key: 'mute', icon: <MicOff size={14} />, label: t('muteThem') }
      );
      if (!prefs.roomAllowsUnmute) {
        items.push({
          key: 'stop-talk',
          icon: <MicOff size={14} />,
          label: t('stopLettingThemTalk'),
        });
      }
    }
    if (!camOff)
      items.push({ key: 'camera', icon: <VideoOff size={14} />, label: t('turnOffTheirCamera') });
    if (sharing)
      items.push({ key: 'screen', icon: <MonitorX size={14} />, label: t('stopTheirScreen') });
    items.push({ type: 'divider' });
    items.push({
      key: 'remove',
      icon: <UserX size={14} />,
      label: t('removeParticipantAction', { defaultValue: 'Remove from room' }),
      danger: true,
    });
  }

  return {
    items,
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation();
      switch (key) {
        case 'pin':
          view.togglePin(participant.identity);
          break;
        case 'spotlight':
          view.setSpotlightForAll(spotlit ? null : participant.identity);
          break;
        case 'fullscreen':
          onFullscreen?.();
          break;
        case 'lower-hand':
          view.lowerHand(participant);
          break;
        case 'silence':
          view.toggleSilenced(participant);
          break;
        case 'ask-unmute':
          view.askToUnmute(participant);
          message.success(t('askedToUnmuteSent', { name }));
          break;
        case 'allow-talk':
          void setTalk(true);
          if (view.hands.has(participant.identity)) view.lowerHand(participant);
          break;
        case 'stop-talk':
          void setTalk(false);
          break;
        case 'mute':
          void turnOff('microphone', t('mutedThem', { name }));
          break;
        case 'camera':
          void turnOff('camera', t('cameraTurnedOffFor', { name }));
          break;
        case 'screen':
          void turnOff('screen', t('screenStoppedFor', { name }));
          break;
        case 'remove':
          confirmRemove();
          break;
      }
    },
  };
}
