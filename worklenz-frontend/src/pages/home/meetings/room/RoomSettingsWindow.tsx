import React from 'react';
import { useLocalParticipant, useMediaDeviceSelect } from '@livekit/components-react';
import type { LocalVideoTrack } from 'livekit-client';

import { MeetingSettings, type HostControls, type SettingsTab } from './MeetingSettings';
import { useRoomPrefs } from './RoomPrefs';
import { patchJoinChoices } from './joinChoices';
import { playTestSound } from './deviceHelpers';

interface RoomSettingsWindowProps {
  open: boolean;
  onClose: () => void;
  host?: HostControls;
  initialTab?: SettingsTab;
}

/** The settings window inside a call: devices come from LiveKit, choices from the room. */
export const RoomSettingsWindow: React.FC<RoomSettingsWindowProps> = ({
  open,
  onClose,
  host,
  initialTab,
}) => {
  const prefs = useRoomPrefs();
  const mic = useMediaDeviceSelect({ kind: 'audioinput', requestPermissions: false });
  const cam = useMediaDeviceSelect({ kind: 'videoinput', requestPermissions: false });
  const out = useMediaDeviceSelect({ kind: 'audiooutput', requestPermissions: false });
  const { microphoneTrack, cameraTrack } = useLocalParticipant();
  // Only measure the mic while the window is open.
  const micTrack = open ? (microphoneTrack?.track?.mediaStreamTrack ?? null) : null;
  const canPickOutput =
    typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

  const pick =
    (select: typeof mic, key: 'audioDeviceId' | 'videoDeviceId' | 'outputDeviceId') =>
    (id: string) => {
      void select.setActiveMediaDevice(id || 'default');
      patchJoinChoices({ [key]: id });
    };

  return (
    <MeetingSettings
      open={open}
      onClose={onClose}
      initialTab={initialTab}
      host={host}
      audio={{
        mic: {
          devices: mic.devices,
          activeId: mic.activeDeviceId,
          onChange: pick(mic, 'audioDeviceId'),
        },
        speaker: canPickOutput
          ? {
              devices: out.devices,
              activeId: out.activeDeviceId,
              onChange: pick(out, 'outputDeviceId'),
            }
          : null,
        micTrack,
        noise: prefs.noise,
        onNoise: prefs.setNoise,
        onTestSound: () => void playTestSound(out.activeDeviceId),
        chime: prefs.chime,
        onChime: prefs.setChime,
      }}
      video={{
        camera: {
          devices: cam.devices,
          activeId: cam.activeDeviceId,
          onChange: pick(cam, 'videoDeviceId'),
        },
        previewTrack: open ? ((cameraTrack?.track as LocalVideoTrack | undefined) ?? null) : null,
        mirror: prefs.mirror,
        onMirror: prefs.setMirror,
        blur: prefs.blur,
        onBlur: prefs.setBlur,
        canBlur: prefs.canBlur,
      }}
    />
  );
};
