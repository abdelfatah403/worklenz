import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useLocalParticipant,
  useMediaDeviceSelect,
  useTrackToggle,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import {
  Check,
  ChevronUp,
  Ellipsis,
  Hand,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  MonitorUp,
  PhoneOff,
  Settings,
  SmilePlus,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';

import { Dropdown, Popover, Tooltip, message } from '@/shared/antd-imports';
import type { MenuProps } from 'antd';
import { canShareScreenNatively } from './participantInfo';
import { REACTIONS, useRoomView } from './RoomViewContext';
import { isTypingTarget, shortcutLabel } from './deviceHelpers';
import { useRoomPrefs } from './RoomPrefs';

type Panel = 'people' | 'chat' | null;

interface RoomDockProps {
  panel: Panel;
  unreadChat: number;
  pendingCount: number;
  onPanel: (panel: Panel) => void;
  onLeave: () => void;
  onSettings: () => void;
}

const DevicePicker: React.FC<{
  kind: MediaDeviceKind;
  label: string;
  danger: boolean;
}> = ({ kind, label, danger }) => {
  const { t } = useTranslation('meetings');
  const prefs = useRoomPrefs();
  const main = useMediaDeviceSelect({ kind, requestPermissions: false });
  // The mic menu also picks the speaker and switches noise suppression.
  const output = useMediaDeviceSelect({ kind: 'audiooutput', requestPermissions: false });
  const isMic = kind === 'audioinput';

  const list = (
    devices: MediaDeviceInfo[],
    active: string,
    prefix: string
  ): NonNullable<MenuProps['items']> =>
    devices.length
      ? devices.map(d => ({
          key: `${prefix}${d.deviceId}`,
          label: (
            <span className="room-device">
              <span>{d.label || t('defaultDevice')}</span>
              {d.deviceId === active ? <Check size={14} /> : null}
            </span>
          ),
        }))
      : [{ key: `${prefix}none`, label: t('noDevices'), disabled: true }];

  const items: NonNullable<MenuProps['items']> = isMic
    ? [
        {
          type: 'group',
          label: t('microphone'),
          children: list(main.devices, main.activeDeviceId, 'in:'),
        },
        ...(output.devices.length
          ? [
              {
                type: 'group' as const,
                label: t('speaker'),
                children: list(output.devices, output.activeDeviceId, 'out:'),
              },
            ]
          : []),
        { type: 'divider' },
        {
          key: 'noise',
          label: (
            <span className="room-device">
              <span>{t('noiseSuppression')}</span>
              {prefs.noise ? <Check size={14} /> : null}
            </span>
          ),
        },
      ]
    : [
        ...list(main.devices, main.activeDeviceId, 'in:'),
        ...(prefs.canBlur
          ? [
              { type: 'divider' as const },
              {
                key: 'blur',
                label: (
                  <span className="room-device">
                    <span>{t('blurBackground')}</span>
                    {prefs.blur ? <Check size={14} /> : null}
                  </span>
                ),
              },
            ]
          : []),
      ];

  return (
    <Dropdown
      trigger={['click']}
      placement="top"
      menu={{
        items,
        onClick: ({ key }) => {
          if (key === 'noise') prefs.setNoise(!prefs.noise);
          else if (key === 'blur') prefs.setBlur(!prefs.blur);
          else if (key.startsWith('in:') && key !== 'in:none')
            void main.setActiveMediaDevice(key.slice(3));
          else if (key.startsWith('out:') && key !== 'out:none')
            void output.setActiveMediaDevice(key.slice(4));
        },
      }}
    >
      <button
        type="button"
        className={`room-dock__caret${danger ? ' is-off' : ''}`}
        aria-label={label}
      >
        <ChevronUp size={14} />
      </button>
    </Dropdown>
  );
};

/** The floating bar: mic, camera, screen, people, chat, leave. */
export const RoomDock: React.FC<RoomDockProps> = ({
  panel,
  unreadChat,
  pendingCount,
  onPanel,
  onLeave,
  onSettings,
}) => {
  const { t } = useTranslation('meetings');
  const prefs = useRoomPrefs();
  const mic = useTrackToggle({ source: Track.Source.Microphone });
  const cam = useTrackToggle({ source: Track.Source.Camera });
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();
  const view = useRoomView();
  const [reactOpen, setReactOpen] = useState(false);
  const handLabel = view.myHandUp ? t('lowerYourHand') : t('raiseHand');

  // Full screen for the whole call (video, bar and panel), not just one tile.
  const [isFull, setIsFull] = useState(
    () => typeof document !== 'undefined' && !!document.fullscreenElement
  );
  useEffect(() => {
    const onChange = () => setIsFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const canFullscreen =
    typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;
  const toggleFull = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    const room = document.querySelector('.room') as HTMLElement | null;
    void (room ?? document.documentElement)
      .requestFullscreen?.()
      .catch(() => message.error(t('fullScreenFailed')));
  };
  const fullLabel = isFull ? t('exitFullScreen') : t('fullScreen');

  const deviceError = (kind: 'mic' | 'camera') => () =>
    message.error(kind === 'mic' ? t('micError') : t('cameraError'));

  // Ctrl+D mic, Ctrl+E camera (Cmd on a Mac), the same keys as on the pre-join screen.
  const toggles = useRef({ mic, cam, canTalk: prefs.canTalk });
  useEffect(() => {
    toggles.current = { mic, cam, canTalk: prefs.canTalk };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || isTypingTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === 'd') {
        e.preventDefault();
        if (!toggles.current.canTalk && !toggles.current.mic.enabled) {
          message.info(t('hostTurnedOffUnmute'));
          return;
        }
        void toggles.current.mic.toggle().catch(deviceError('mic'));
      } else if (key === 'e') {
        e.preventDefault();
        void toggles.current.cam.toggle().catch(deviceError('camera'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleScreen = async () => {
    if (!prefs.canShare && !isScreenShareEnabled) {
      message.info(t('hostTurnedOffSharing'));
      return;
    }
    if (!canShareScreenNatively()) {
      message.warning(
        t('screenShareUnsupportedToast', {
          defaultValue:
            "Your browser or device doesn't allow screen sharing. Join from a desktop browser to share your screen.",
        })
      );
      return;
    }
    try {
      await localParticipant.setScreenShareEnabled(!isScreenShareEnabled);
    } catch (error) {
      // Closing the browser's picker isn't an error worth reporting.
      if (error instanceof DOMException && error.name === 'NotAllowedError') return;
      message.error(
        t('screenShareFailedToast', { defaultValue: 'Could not start screen sharing' })
      );
    }
  };

  const micBlocked = !prefs.canTalk && !mic.enabled;
  const micLabel = micBlocked
    ? t('hostTurnedOffUnmute')
    : mic.enabled
      ? t('muteMic')
      : t('unmuteMic');
  const camLabel = cam.enabled ? t('cameraTurnOff') : t('cameraTurnOn');
  const shareLabel = isScreenShareEnabled
    ? t('stopScreenShareButton', { defaultValue: 'Stop sharing' })
    : t('shareScreenButton', { defaultValue: 'Share screen' });

  return (
    <div className="room-dock" role="toolbar" aria-label={t('callControls')}>
      <span className={`room-dock__group${mic.enabled ? '' : ' is-off'}`}>
        <Tooltip title={`${micLabel} · ${shortcutLabel('D')}`}>
          <button
            type="button"
            className="room-dock__btn"
            aria-label={micLabel}
            aria-pressed={!mic.enabled}
            aria-keyshortcuts="Control+D"
            disabled={mic.pending || micBlocked}
            onClick={() => void mic.toggle().catch(deviceError('mic'))}
          >
            {mic.enabled ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
        </Tooltip>
        <DevicePicker kind="audioinput" label={t('chooseMic')} danger={!mic.enabled} />
      </span>

      <span className={`room-dock__group${cam.enabled ? '' : ' is-off'}`}>
        <Tooltip title={`${camLabel} · ${shortcutLabel('E')}`}>
          <button
            type="button"
            className="room-dock__btn"
            aria-label={camLabel}
            aria-pressed={!cam.enabled}
            aria-keyshortcuts="Control+E"
            disabled={cam.pending}
            onClick={() => void cam.toggle().catch(deviceError('camera'))}
          >
            {cam.enabled ? <Video size={20} /> : <VideoOff size={20} />}
          </button>
        </Tooltip>
        <DevicePicker kind="videoinput" label={t('chooseCamera')} danger={!cam.enabled} />
      </span>

      <Tooltip title={shareLabel}>
        <button
          type="button"
          className={`room-dock__btn is-solo is-wide-only${isScreenShareEnabled ? ' is-on' : ''}`}
          aria-label={shareLabel}
          aria-pressed={isScreenShareEnabled}
          onClick={() => void toggleScreen()}
        >
          <MonitorUp size={20} />
        </button>
      </Tooltip>

      <Tooltip title={handLabel}>
        <button
          type="button"
          className={`room-dock__btn is-solo is-wide-only${view.myHandUp ? ' is-hand' : ''}`}
          aria-label={handLabel}
          aria-pressed={view.myHandUp}
          onClick={view.toggleMyHand}
        >
          <Hand size={20} />
        </button>
      </Tooltip>

      <Popover
        open={reactOpen}
        onOpenChange={setReactOpen}
        trigger="click"
        placement="top"
        arrow={false}
        overlayClassName="room-react-pop"
        content={
          <div className="room-react" role="group" aria-label={t('reactions')}>
            {REACTIONS.map(emoji => (
              <button
                key={emoji}
                type="button"
                onClick={() => view.react(emoji)}
                aria-label={emoji}
              >
                {emoji}
              </button>
            ))}
          </div>
        }
      >
        <Tooltip title={reactOpen ? '' : t('reactions')}>
          <button
            type="button"
            className={`room-dock__btn is-solo${reactOpen ? ' is-on' : ''}`}
            aria-label={t('reactions')}
            aria-expanded={reactOpen}
          >
            <SmilePlus size={20} />
          </button>
        </Tooltip>
      </Popover>

      <Tooltip title={t('peopleTab')}>
        <button
          type="button"
          className={`room-dock__btn is-solo${panel === 'people' ? ' is-on' : ''}`}
          aria-label={t('peopleTab')}
          aria-pressed={panel === 'people'}
          onClick={() => onPanel(panel === 'people' ? null : 'people')}
        >
          <Users size={20} />
          {pendingCount ? <span className="room-dock__count">{pendingCount}</span> : null}
        </button>
      </Tooltip>

      <Tooltip title={t('chatTab')}>
        <button
          type="button"
          className={`room-dock__btn is-solo${panel === 'chat' ? ' is-on' : ''}`}
          aria-label={t('chatTab')}
          aria-pressed={panel === 'chat'}
          onClick={() => onPanel(panel === 'chat' ? null : 'chat')}
        >
          <MessageSquare size={20} />
          {unreadChat && panel !== 'chat' ? <i className="room-dock__dot" /> : null}
        </button>
      </Tooltip>

      {canFullscreen ? (
        <Tooltip title={fullLabel}>
          <button
            type="button"
            className={`room-dock__btn is-solo is-wide-only${isFull ? ' is-on' : ''}`}
            aria-label={fullLabel}
            aria-pressed={isFull}
            onClick={toggleFull}
          >
            {isFull ? <Minimize size={20} /> : <Maximize size={20} />}
          </button>
        </Tooltip>
      ) : null}

      {/* Phones: hand, screen share and full screen fold into one More menu so the bar fits. */}
      <Dropdown
        trigger={['click']}
        placement="top"
        menu={{
          items: [
            { key: 'hand', icon: <Hand size={16} />, label: handLabel },
            ...(canShareScreenNatively()
              ? [{ key: 'share', icon: <MonitorUp size={16} />, label: shareLabel }]
              : []),
            ...(canFullscreen
              ? [
                  {
                    key: 'full',
                    icon: isFull ? <Minimize size={16} /> : <Maximize size={16} />,
                    label: fullLabel,
                  },
                ]
              : []),
            { key: 'settings', icon: <Settings size={16} />, label: t('settingsTitle') },
          ],
          onClick: ({ key }) => {
            if (key === 'hand') view.toggleMyHand();
            else if (key === 'share') void toggleScreen();
            else if (key === 'full') toggleFull();
            else if (key === 'settings') onSettings();
          },
        }}
      >
        <button
          type="button"
          className={`room-dock__btn is-solo is-narrow-only${view.myHandUp ? ' is-hand' : ''}`}
          aria-label={t('moreOptions')}
        >
          <Ellipsis size={20} />
        </button>
      </Dropdown>

      <Tooltip title={t('settingsTitle')}>
        <button
          type="button"
          className="room-dock__btn is-solo is-wide-only"
          aria-label={t('settingsTitle')}
          onClick={onSettings}
        >
          <Settings size={20} />
        </button>
      </Tooltip>

      <span className="room-dock__sep" />

      <button type="button" className="room-dock__leave" onClick={onLeave}>
        <PhoneOff size={18} /> <span>{t('leaveButton')}</span>
      </button>
    </div>
  );
};
