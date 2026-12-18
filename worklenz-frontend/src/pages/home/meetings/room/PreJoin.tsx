import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  Room,
  type LocalAudioTrack,
  type LocalVideoTrack,
} from 'livekit-client';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Mic,
  MicOff,
  Play,
  ShieldAlert,
  Users,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';

import { Dropdown, Tooltip } from '@/shared/antd-imports';
import type { MenuProps } from 'antd';
import { initials, personColor } from './participantInfo';
import { loadJoinChoices, micConstraints, saveJoinChoices, type JoinChoices } from './joinChoices';
import { applyBlur } from './backgroundBlur';
import { isTypingTarget, playTestSound, shortcutLabel } from './deviceHelpers';
import { MicBars, useMicHeard } from './useMicLevel';

interface PreJoinProps {
  title: string;
  hostLine: string;
  userName: string;
  userKey: string;
  avatarUrl?: string | null;
  /** When the room closes, for "Ends in 42 min". */
  expiresAt?: string | null;
  /** How many people the host has let in so far. */
  approvedCount?: number;
  onJoin: (choices: JoinChoices) => void;
  /**
   * "ask": you aren't let in yet, so the main button knocks ("Ask to join") and the choices are
   * kept for when the host says yes. "join" (default): straight into the call.
   */
  mode?: 'join' | 'ask';
  /** The knock is being sent. */
  busy?: boolean;
  onBack: () => void;
}

type Devices = Record<'audioinput' | 'videoinput' | 'audiooutput', MediaDeviceInfo[]>;
/** Why a camera or mic could not start: the browser said no, there is none, or something else. */
type DeviceProblem = 'blocked' | 'missing' | 'other' | null;

const problemOf = (error: unknown): DeviceProblem => {
  const name = (error as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  return 'other';
};

/** Minutes until the room closes, refreshed every 30 seconds. */
function useMinutesLeft(expiresAt?: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [expiresAt]);
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 60_000)) : null;
}

/** Check camera and mic, pick devices, then join. Preview in the middle, everything else in one row. */
export const PreJoin: React.FC<PreJoinProps> = ({
  title,
  hostLine,
  userName,
  userKey,
  avatarUrl,
  expiresAt,
  approvedCount = 0,
  onJoin,
  onBack,
  mode = 'join',
  busy = false,
}) => {
  const { t } = useTranslation('meetings');
  const [choices, setChoices] = useState<JoinChoices>(loadJoinChoices);
  const [devices, setDevices] = useState<Devices>({
    audioinput: [],
    videoinput: [],
    audiooutput: [],
  });
  const [videoTrack, setVideoTrack] = useState<LocalVideoTrack | null>(null);
  const [audioTrack, setAudioTrack] = useState<LocalAudioTrack | null>(null);
  const [camProblem, setCamProblem] = useState<DeviceProblem>(null);
  const [micProblem, setMicProblem] = useState<DeviceProblem>(null);
  // Bumped by "Try again" so the camera and mic are asked for once more.
  const [attempt, setAttempt] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Only flips when you start or stop talking, so the screen doesn't redraw with every sound.
  const heard = useMicHeard(audioTrack?.mediaStreamTrack);
  const minutesLeft = useMinutesLeft(expiresAt);

  const update = (patch: Partial<JoinChoices>) => setChoices(prev => ({ ...prev, ...patch }));

  const loadDevices = useCallback(async () => {
    const [audioinput, videoinput, audiooutput] = await Promise.all([
      Room.getLocalDevices('audioinput', false).catch(() => []),
      Room.getLocalDevices('videoinput', false).catch(() => []),
      Room.getLocalDevices('audiooutput', false).catch(() => []),
    ]);
    setDevices({ audioinput, videoinput, audiooutput });
  }, []);

  useEffect(() => {
    void loadDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', loadDevices);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', loadDevices);
  }, [loadDevices]);

  // Camera preview follows the camera switch and the chosen camera.
  useEffect(() => {
    if (!choices.camOn) return;
    let track: LocalVideoTrack | null = null;
    let cancelled = false;
    createLocalVideoTrack({ deviceId: choices.videoDeviceId || undefined })
      .then(created => {
        if (cancelled) {
          created.stop();
          return;
        }
        track = created;
        setCamProblem(null);
        setVideoTrack(created);
        void loadDevices();
      })
      .catch(error => {
        if (!cancelled) setCamProblem(problemOf(error));
      });
    return () => {
      cancelled = true;
      track?.stop();
      setVideoTrack(null);
    };
  }, [choices.camOn, choices.videoDeviceId, attempt, loadDevices]);

  useEffect(() => {
    const el = videoRef.current;
    if (!videoTrack || !el) return;
    videoTrack.attach(el);
    return () => {
      videoTrack.detach(el);
    };
  }, [videoTrack]);

  // Blur follows its switch on the preview too, so you see what others will see.
  useEffect(() => {
    if (videoTrack) void applyBlur(videoTrack, choices.blur);
  }, [videoTrack, choices.blur]);

  // Mic preview (for the level meter) follows the mic switch, the chosen mic and noise suppression.
  useEffect(() => {
    if (!choices.micOn) return;
    let track: LocalAudioTrack | null = null;
    let cancelled = false;
    createLocalAudioTrack(micConstraints(choices))
      .then(created => {
        if (cancelled) {
          created.stop();
          return;
        }
        track = created;
        setMicProblem(null);
        setAudioTrack(created);
        void loadDevices();
      })
      .catch(error => {
        if (!cancelled) setMicProblem(problemOf(error));
      });
    return () => {
      cancelled = true;
      track?.stop();
      setAudioTrack(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choices.micOn, choices.audioDeviceId, choices.noiseSuppression, attempt, loadDevices]);

  const stopPreview = () => {
    videoTrack?.stop();
    audioTrack?.stop();
  };

  const join = (muted = false) => {
    if (busy) return;
    // "Join muted" is for this call only: the saved choices keep the mic and camera as they were.
    saveJoinChoices(choices);
    // Knocking keeps the preview running until the waiting screen replaces this one.
    if (mode === 'join') stopPreview();
    onJoin(muted ? { ...choices, micOn: false, camOn: false } : choices);
  };

  // Ctrl+D mic, Ctrl+E camera, Enter joins (Cmd on a Mac). The same keys work in the room.
  const joinRef = useRef(join);
  useEffect(() => {
    joinRef.current = join;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'd') {
        e.preventDefault();
        setChoices(prev => ({ ...prev, micOn: !prev.micOn }));
      } else if (mod && key === 'e') {
        e.preventDefault();
        setChoices(prev => ({ ...prev, camOn: !prev.camOn }));
      } else if (key === 'enter' && !mod && !e.shiftKey) {
        e.preventDefault();
        joinRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const canPickOutput =
    typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

  // The browser hides device names until it's allowed to use them; say what kind it is instead.
  const deviceName = (list: MediaDeviceInfo[], id: string, kind: string) => {
    const chosen = id ? list.find(d => d.deviceId === id) : undefined;
    const fallback = list.find(d => d.deviceId === 'default') ?? list[0];
    return chosen?.label || fallback?.label || kind;
  };

  const deviceItems = (list: MediaDeviceInfo[], active: string): NonNullable<MenuProps['items']> =>
    [
      { value: '', label: t('defaultDevice') },
      ...list
        .filter(d => d.deviceId && d.deviceId !== 'default')
        .map(d => ({ value: d.deviceId, label: d.label || t('defaultDevice') })),
    ].map(d => ({
      key: `dev:${d.value}`,
      label: (
        <span className="room-device">
          <span>{d.label}</span>
          {d.value === active ? <Check size={14} /> : null}
        </span>
      ),
    }));

  const micLabel = choices.micOn ? t('muteMic') : t('unmuteMic');
  const camLabel = choices.camOn ? t('cameraTurnOff') : t('cameraTurnOn');

  // What the line on top of the video says about the mic.
  const micNote = !choices.micOn
    ? t('micIsOff')
    : micProblem
      ? t('micError')
      : heard
        ? t('micHearsYou')
        : t('micSaySomething');
  const micHeard = choices.micOn && !micProblem && heard;

  // A problem card on the video: a blocked camera or mic first, then a missing one.
  const problem =
    choices.camOn && camProblem
      ? { kind: 'camera' as const, why: camProblem }
      : choices.micOn && micProblem
        ? { kind: 'mic' as const, why: micProblem }
        : null;

  return (
    <div className="room prejoin">
      <header className="prejoin__bar">
        <button type="button" className="room__pill" onClick={onBack}>
          <ArrowLeft size={16} /> {t('backToMeetingsButton', { defaultValue: 'Back to Rooms' })}
        </button>
        <div className="prejoin__heading">
          <h1>{title}</h1>
          <p>{hostLine}</p>
        </div>
        <div className="prejoin__facts">
          {minutesLeft !== null ? (
            <span className="room__pill is-quiet">
              <Clock size={14} /> {t('endsInMinutes', { count: minutesLeft })}
            </span>
          ) : null}
          {approvedCount > 0 ? (
            <span className="room__pill is-quiet">
              <Users size={14} /> {t('letInCount', { count: approvedCount })}
            </span>
          ) : null}
        </div>
      </header>

      <div className="prejoin__stage">
        <div className="prejoin__preview">
          {videoTrack ? (
            <video
              ref={videoRef}
              className={`prejoin__video${choices.mirror ? ' is-mirror' : ''}`}
              muted
              playsInline
            />
          ) : (
            <span
              className="room-tile__face prejoin__face"
              style={{ background: personColor(userKey) }}
            >
              {avatarUrl ? <img src={avatarUrl} alt="" /> : initials(userName)}
            </span>
          )}

          {/* The problem card says it better when the mic or camera is blocked. */}
          {problem ? null : (
            <span className={`prejoin__hear${micHeard ? ' is-ok' : ''}`} aria-live="polite">
              {micNote}
            </span>
          )}

          {problem ? (
            <div className="prejoin__problem" role="alert">
              <ShieldAlert size={18} />
              <div>
                <b>
                  {problem.why === 'blocked'
                    ? t(problem.kind === 'camera' ? 'cameraBlockedTitle' : 'micBlockedTitle')
                    : problem.why === 'missing'
                      ? t(problem.kind === 'camera' ? 'cameraMissingTitle' : 'micMissingTitle')
                      : t(problem.kind === 'camera' ? 'cameraError' : 'micError')}
                </b>
                <p>
                  {problem.why === 'blocked'
                    ? t('deviceBlockedHelp')
                    : problem.why === 'missing'
                      ? t('deviceMissingHelp')
                      : t('deviceOtherHelp')}
                </p>
                <button type="button" onClick={() => setAttempt(n => n + 1)}>
                  {t('tryAgain')}
                </button>
              </div>
            </div>
          ) : null}

          <div className="prejoin__toggles">
            <Tooltip title={`${micLabel} · ${shortcutLabel('D')}`}>
              <button
                type="button"
                className={`room-dock__btn is-solo${choices.micOn ? '' : ' is-muted'}`}
                aria-pressed={!choices.micOn}
                aria-label={micLabel}
                aria-keyshortcuts="Control+D"
                onClick={() => update({ micOn: !choices.micOn })}
              >
                {choices.micOn ? <Mic size={20} /> : <MicOff size={20} />}
              </button>
            </Tooltip>
            <Tooltip title={`${camLabel} · ${shortcutLabel('E')}`}>
              <button
                type="button"
                className={`room-dock__btn is-solo${choices.camOn ? '' : ' is-muted'}`}
                aria-pressed={!choices.camOn}
                aria-label={camLabel}
                aria-keyshortcuts="Control+E"
                onClick={() => update({ camOn: !choices.camOn })}
              >
                {choices.camOn ? <Video size={20} /> : <VideoOff size={20} />}
              </button>
            </Tooltip>
          </div>
          <span className="prejoin__name">{userName}</span>
          <MicBars
            track={audioTrack?.mediaStreamTrack}
            className="prejoin__level"
            label={t('micLevel')}
            variant="wave"
            active={choices.micOn}
          />
        </div>

        <div className="prejoin__row">
          <div className="prejoin__devices">
            <Dropdown
              trigger={['click']}
              placement="top"
              menu={{
                items: deviceItems(devices.audioinput, choices.audioDeviceId),
                onClick: ({ key }) => update({ audioDeviceId: key.slice(4) }),
              }}
            >
              <button type="button" className="prejoin__chip" aria-label={t('chooseMic')}>
                <Mic size={15} />
                <span>
                  {deviceName(devices.audioinput, choices.audioDeviceId, t('microphone'))}
                </span>
                <ChevronDown size={13} />
              </button>
            </Dropdown>

            <Dropdown
              trigger={['click']}
              placement="top"
              menu={{
                items: deviceItems(devices.videoinput, choices.videoDeviceId),
                onClick: ({ key }) => update({ videoDeviceId: key.slice(4) }),
              }}
            >
              <button type="button" className="prejoin__chip" aria-label={t('chooseCamera')}>
                <Video size={15} />
                <span>{deviceName(devices.videoinput, choices.videoDeviceId, t('camera'))}</span>
                <ChevronDown size={13} />
              </button>
            </Dropdown>

            <Dropdown
              trigger={['click']}
              placement="top"
              menu={{
                items: [
                  ...(canPickOutput
                    ? deviceItems(devices.audiooutput, choices.outputDeviceId)
                    : []),
                  ...(canPickOutput ? [{ type: 'divider' as const }] : []),
                  {
                    key: 'test',
                    label: (
                      <span className="prejoin__test">
                        <Play size={13} fill="currentColor" /> {t('playTestSound')}
                      </span>
                    ),
                  },
                ],
                onClick: ({ key }) => {
                  if (key === 'test') void playTestSound(choices.outputDeviceId);
                  else update({ outputDeviceId: key.slice(4) });
                },
              }}
            >
              <button type="button" className="prejoin__chip" aria-label={t('speaker')}>
                <Volume2 size={15} />
                <span>
                  {canPickOutput
                    ? deviceName(devices.audiooutput, choices.outputDeviceId, t('speaker'))
                    : t('speaker')}
                </span>
                <ChevronDown size={13} />
              </button>
            </Dropdown>
          </div>

          <div className="prejoin__actions">
            {mode === 'join' ? (
              <button type="button" className="prejoin__muted" onClick={() => join(true)}>
                {t('joinMutedButton')}
              </button>
            ) : null}
            <Tooltip title={shortcutLabel('Enter', false)}>
              <button
                type="button"
                className="prejoin__join"
                aria-keyshortcuts="Enter"
                disabled={busy}
                onClick={() => join()}
              >
                {mode === 'ask' ? t('askToJoin') : t('joinNow')}
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
};
