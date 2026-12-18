import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocalParticipant, useLocalParticipantPermissions } from '@livekit/components-react';
import type { LocalAudioTrack, LocalVideoTrack, Participant } from 'livekit-client';

import { message } from '@/shared/antd-imports';
import { applyBlur, blurSupported } from './backgroundBlur';
import { loadJoinChoices, micConstraints, patchJoinChoices } from './joinChoices';

/** LiveKit's numbers for track kinds in publish permissions. */
const SOURCE_MICROPHONE = 2;
const SOURCE_SCREEN_SHARE = 3;

/** An empty list means "anything"; otherwise only what is listed may be published. */
export const mayPublish = (participant: Participant | undefined, source: number): boolean => {
  const sources = participant?.permissions?.canPublishSources ?? [];
  return sources.length === 0 || (sources as number[]).includes(source);
};
export const MIC_SOURCE = SOURCE_MICROPHONE;

interface RoomPrefs {
  noise: boolean;
  setNoise: (on: boolean) => void;
  blur: boolean;
  setBlur: (on: boolean) => void;
  canBlur: boolean;
  mirror: boolean;
  setMirror: (on: boolean) => void;
  chime: boolean;
  setChime: (on: boolean) => void;
  /** False while the host has turned unmuting off and hasn't let this person talk. */
  canTalk: boolean;
  /** False while the host has turned screen sharing off. */
  canShare: boolean;
  /** The room's own setting: can people unmute themselves. */
  roomAllowsUnmute: boolean;
}

const RoomPrefsContext = createContext<RoomPrefs | null>(null);

/**
 * The person's own media choices in the room (saved for next time) plus what the host lets them
 * publish. Lives inside <LiveKitRoom>.
 */
export const RoomPrefsProvider: React.FC<{
  isAdmin: boolean;
  roomAllowsUnmute: boolean;
  children: React.ReactNode;
}> = ({ isAdmin, roomAllowsUnmute, children }) => {
  const { t } = useTranslation('meetings');
  const { localParticipant, cameraTrack, microphoneTrack } = useLocalParticipant();
  // Re-renders when the host changes what this person may publish.
  const permissions = useLocalParticipantPermissions();
  const [saved] = useState(loadJoinChoices);
  const [noise, setNoiseState] = useState(saved.noiseSuppression);
  const [blur, setBlurState] = useState(saved.blur);
  const [mirror, setMirrorState] = useState(saved.mirror);
  const [chime, setChimeState] = useState(saved.chime);
  const canBlur = blurSupported();

  // Blur follows the choice whenever the camera track changes (turned on, switched camera).
  const camTrack = cameraTrack?.track as LocalVideoTrack | undefined;
  useEffect(() => {
    if (!camTrack) return;
    void applyBlur(camTrack, blur).then(ok => {
      if (!ok && blur) message.error(t('blurFailed'));
    });
  }, [camTrack, blur, t]);

  const micTrack = microphoneTrack?.track as LocalAudioTrack | undefined;
  const setNoise = useCallback(
    (on: boolean) => {
      setNoiseState(on);
      const choices = patchJoinChoices({ noiseSuppression: on });
      void micTrack
        ?.restartTrack(
          micConstraints({ audioDeviceId: choices.audioDeviceId, noiseSuppression: on })
        )
        .then(() => message.success(on ? t('noiseOn') : t('noiseOff')))
        .catch(() => message.error(t('micError')));
    },
    [micTrack, t]
  );
  const setBlur = useCallback((on: boolean) => {
    setBlurState(on);
    patchJoinChoices({ blur: on });
  }, []);
  const setMirror = useCallback((on: boolean) => {
    setMirrorState(on);
    patchJoinChoices({ mirror: on });
  }, []);
  const setChime = useCallback((on: boolean) => {
    setChimeState(on);
    patchJoinChoices({ chime: on });
  }, []);

  const sources = (permissions?.canPublishSources ?? []) as number[];
  const canTalk = isAdmin || sources.length === 0 || sources.includes(SOURCE_MICROPHONE);
  const canShare = isAdmin || sources.length === 0 || sources.includes(SOURCE_SCREEN_SHARE);

  // Tell people when the host takes the mic away or gives it back (not on joining).
  const lastCanTalk = useRef(canTalk);
  useEffect(() => {
    if (lastCanTalk.current === canTalk) return;
    lastCanTalk.current = canTalk;
    if (localParticipant) message.info(canTalk ? t('youCanTalkNow') : t('hostTurnedOffUnmute'));
  }, [canTalk, localParticipant, t]);

  const value = useMemo<RoomPrefs>(
    () => ({
      noise,
      setNoise,
      blur,
      setBlur,
      canBlur,
      mirror,
      setMirror,
      chime,
      setChime,
      canTalk,
      canShare,
      roomAllowsUnmute,
    }),
    [
      noise,
      setNoise,
      blur,
      setBlur,
      canBlur,
      mirror,
      setMirror,
      chime,
      setChime,
      canTalk,
      canShare,
      roomAllowsUnmute,
    ]
  );
  return <RoomPrefsContext.Provider value={value}>{children}</RoomPrefsContext.Provider>;
};

export function useRoomPrefs(): RoomPrefs {
  const value = useContext(RoomPrefsContext);
  if (!value) throw new Error('useRoomPrefs must be used inside RoomPrefsProvider');
  return value;
}
