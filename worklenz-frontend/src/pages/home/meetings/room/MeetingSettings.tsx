import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalVideoTrack } from 'livekit-client';
import { Keyboard, Mic, Play, ShieldCheck, Video, X } from 'lucide-react';

import { Modal, Popconfirm, Switch } from '@/shared/antd-imports';
import type { IRoomSettings } from '@/types/meetings/meetings.types';
import { shortcutLabel } from './deviceHelpers';
import { MicBars } from './useMicLevel';

export interface DeviceList {
  devices: MediaDeviceInfo[];
  activeId: string;
  onChange: (deviceId: string) => void;
}

export interface AudioSettings {
  mic: DeviceList;
  /** Null where the browser can't pick a speaker. */
  speaker: DeviceList | null;
  /** The live mic, for the level meter (null when closed or off). */
  micTrack: MediaStreamTrack | null;
  noise: boolean;
  onNoise: (on: boolean) => void;
  onTestSound: () => void;
  chime: boolean;
  onChime: (on: boolean) => void;
}

export interface VideoSettings {
  camera: DeviceList;
  previewTrack: LocalVideoTrack | null;
  mirror: boolean;
  onMirror: (on: boolean) => void;
  blur: boolean;
  onBlur: (on: boolean) => void;
  canBlur: boolean;
}

export interface HostControls {
  locked: boolean;
  onToggleLock: () => void;
  note: string | null;
  onSetNote: (note: string | null) => void;
  settings: IRoomSettings;
  onSetting: (key: keyof IRoomSettings, value: boolean) => void;
  minutesLeft: number;
  onExtend: () => void;
  extending: boolean;
  onMuteAll: () => void;
  isMutingAll: boolean;
  onEndForAll: () => void;
  isEnding: boolean;
}

export type SettingsTab = 'audio' | 'video' | 'shortcuts' | 'host';

interface MeetingSettingsProps {
  open: boolean;
  onClose: () => void;
  audio: AudioSettings;
  video: VideoSettings;
  /** Only for the host, and only inside the room. */
  host?: HostControls;
  initialTab?: SettingsTab;
}

const DeviceSelect: React.FC<{ list: DeviceList; label: string }> = ({ list, label }) => {
  const { t } = useTranslation('meetings');
  const options = list.devices.filter(d => d.deviceId && d.deviceId !== 'default');
  return (
    <select
      className="msettings__select"
      aria-label={label}
      value={options.some(d => d.deviceId === list.activeId) ? list.activeId : ''}
      onChange={e => list.onChange(e.target.value)}
    >
      <option value="">{t('defaultDevice')}</option>
      {options.map(d => (
        <option key={d.deviceId} value={d.deviceId}>
          {d.label || t('defaultDevice')}
        </option>
      ))}
    </select>
  );
};

const Row: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({
  title,
  hint,
  children,
}) => (
  <div className="msettings__row">
    <div className="msettings__text">
      <b>{title}</b>
      {hint ? <span>{hint}</span> : null}
    </div>
    {children}
  </div>
);

/** Camera preview inside the Video tab, using the same track as the call or pre-join screen. */
const Preview: React.FC<{ track: LocalVideoTrack | null; mirror: boolean }> = ({
  track,
  mirror,
}) => {
  const { t } = useTranslation('meetings');
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!track || !el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return (
    <div className="msettings__preview">
      {track ? (
        <video ref={ref} muted playsInline className={mirror ? 'is-mirror' : ''} />
      ) : (
        <span>{t('cameraIsOff')}</span>
      )}
    </div>
  );
};

/** The waiting note: typed here, saved when you leave the box or press Enter. */
const NoteField: React.FC<{ note: string | null; onSave: (note: string | null) => void }> = ({
  note,
  onSave,
}) => {
  const { t } = useTranslation('meetings');
  const [draft, setDraft] = useState(note ?? '');
  const [from, setFrom] = useState(note);
  if (from !== note) {
    setFrom(note);
    setDraft(note ?? '');
  }
  const save = () => {
    const clean = draft.replace(/\s+/g, ' ').trim();
    if ((clean || null) !== (note || null)) onSave(clean || null);
  };
  return (
    <input
      className="msettings__input"
      value={draft}
      maxLength={200}
      placeholder={t('waitingNotePlaceholder')}
      aria-label={t('waitingNoteLabel')}
      onChange={e => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={e => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
};

/** Meeting settings: Audio, Video, Shortcuts, and Host controls for the host. */
export const MeetingSettings: React.FC<MeetingSettingsProps> = ({
  open,
  onClose,
  audio,
  video,
  host,
  initialTab = 'audio',
}) => {
  const { t } = useTranslation('meetings');
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setTab(initialTab);
  }
  const tabs: { key: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { key: 'audio', label: t('settingsAudio'), icon: <Mic size={16} /> },
    { key: 'video', label: t('settingsVideo'), icon: <Video size={16} /> },
    { key: 'shortcuts', label: t('settingsShortcuts'), icon: <Keyboard size={16} /> },
  ];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      title={null}
      closable={false}
      width={760}
      centered
      className="msettings-modal"
      styles={{
        content: { padding: 0, overflow: 'hidden', background: 'transparent', boxShadow: 'none' },
      }}
    >
      <div className="msettings">
        <nav className="msettings__nav" aria-label={t('settingsTitle')}>
          <h2>{t('settingsTitle')}</h2>
          {tabs.map(item => (
            <button
              key={item.key}
              type="button"
              className={tab === item.key ? 'is-on' : ''}
              aria-current={tab === item.key ? 'page' : undefined}
              onClick={() => setTab(item.key)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
          {host ? (
            <>
              <i className="msettings__sep" />
              <button
                type="button"
                className={tab === 'host' ? 'is-on' : ''}
                aria-current={tab === 'host' ? 'page' : undefined}
                onClick={() => setTab('host')}
              >
                <ShieldCheck size={16} />
                <span>{t('settingsHost')}</span>
              </button>
            </>
          ) : null}
        </nav>

        <div className="msettings__main">
          <button
            type="button"
            className="msettings__close"
            aria-label={t('closeButton')}
            onClick={onClose}
          >
            <X size={18} />
          </button>

          {tab === 'audio' ? (
            <>
              <h3>{t('microphone')}</h3>
              <Row title={t('chooseMic')}>
                <DeviceSelect list={audio.mic} label={t('chooseMic')} />
              </Row>
              <MicBars track={audio.micTrack} className="msettings__meter" label={t('micLevel')} />
              <Row title={t('noiseFilter')} hint={t('noiseSuppressionHint')}>
                <Switch
                  checked={audio.noise}
                  onChange={audio.onNoise}
                  aria-label={t('noiseFilter')}
                />
              </Row>

              <h3>{t('speaker')}</h3>
              <Row title={t('chooseSpeaker')}>
                {audio.speaker ? (
                  <DeviceSelect list={audio.speaker} label={t('chooseSpeaker')} />
                ) : null}
              </Row>
              <button type="button" className="msettings__link" onClick={audio.onTestSound}>
                <Play size={12} fill="currentColor" /> {t('playTestSound')}
              </button>
              <Row title={t('chimeTitle')} hint={t('chimeHint')}>
                <Switch
                  checked={audio.chime}
                  onChange={audio.onChime}
                  aria-label={t('chimeTitle')}
                />
              </Row>
            </>
          ) : null}

          {tab === 'video' ? (
            <>
              <h3>{t('camera')}</h3>
              <div className="msettings__video">
                <Preview track={video.previewTrack} mirror={video.mirror} />
                <div className="msettings__video-rows">
                  <Row title={t('chooseCamera')}>
                    <DeviceSelect list={video.camera} label={t('chooseCamera')} />
                  </Row>
                  {video.canBlur ? (
                    <Row title={t('blurBackground')} hint={t('blurBackgroundHint')}>
                      <Switch
                        checked={video.blur}
                        onChange={video.onBlur}
                        aria-label={t('blurBackground')}
                      />
                    </Row>
                  ) : null}
                  <Row title={t('mirrorTitle')} hint={t('mirrorHint')}>
                    <Switch
                      checked={video.mirror}
                      onChange={video.onMirror}
                      aria-label={t('mirrorTitle')}
                    />
                  </Row>
                </div>
              </div>
            </>
          ) : null}

          {tab === 'shortcuts' ? (
            <>
              <h3>{t('settingsShortcuts')}</h3>
              <dl className="msettings__keys">
                <div>
                  <dt>{t('shortcutMic')}</dt>
                  <dd>
                    <kbd>{shortcutLabel('D')}</kbd>
                  </dd>
                </div>
                <div>
                  <dt>{t('shortcutCamera')}</dt>
                  <dd>
                    <kbd>{shortcutLabel('E')}</kbd>
                  </dd>
                </div>
                <div>
                  <dt>{t('shortcutJoin')}</dt>
                  <dd>
                    <kbd>Enter</kbd>
                  </dd>
                </div>
              </dl>
            </>
          ) : null}

          {tab === 'host' && host ? (
            <>
              <h3>{t('hostWhoGetsIn')}</h3>
              <Row title={t('lockRoom')} hint={t('lockRoomHint')}>
                <Switch
                  checked={host.locked}
                  onChange={host.onToggleLock}
                  aria-label={t('lockRoom')}
                />
              </Row>
              <Row title={t('teamAutoAdmit')} hint={t('teamAutoAdmitHint')}>
                <Switch
                  checked={host.settings.team_auto_admit}
                  onChange={v => host.onSetting('team_auto_admit', v)}
                  aria-label={t('teamAutoAdmit')}
                />
              </Row>
              <Row title={t('waitingNoteLabel')}>
                <NoteField note={host.note} onSave={host.onSetNote} />
              </Row>

              <h3>{t('hostWhatPeopleCanDo')}</h3>
              <Row title={t('allowUnmute')} hint={t('allowUnmuteHint')}>
                <Switch
                  checked={host.settings.allow_unmute}
                  onChange={v => host.onSetting('allow_unmute', v)}
                  aria-label={t('allowUnmute')}
                />
              </Row>
              <Row title={t('allowScreenShare')} hint={t('allowScreenShareHint')}>
                <Switch
                  checked={host.settings.allow_screen_share}
                  onChange={v => host.onSetting('allow_screen_share', v)}
                  aria-label={t('allowScreenShare')}
                />
              </Row>
              <Row title={t('allowChat')} hint={t('allowChatHint')}>
                <Switch
                  checked={host.settings.allow_chat}
                  onChange={v => host.onSetting('allow_chat', v)}
                  aria-label={t('allowChat')}
                />
              </Row>

              <h3>{t('hostTheMeeting')}</h3>
              <Row
                title={t('timeLeftMinutes', { count: host.minutesLeft })}
                hint={t('roomClosesThen')}
              >
                <button
                  type="button"
                  className="msettings__btn"
                  disabled={host.extending}
                  onClick={host.onExtend}
                >
                  {t('extend30')}
                </button>
              </Row>
              <Row title={t('everyone')}>
                <div className="msettings__btns">
                  <button
                    type="button"
                    className="msettings__btn"
                    disabled={host.isMutingAll}
                    onClick={host.onMuteAll}
                  >
                    {t('muteAll')}
                  </button>
                  <Popconfirm
                    title={t('endForAllConfirm')}
                    okText={t('endForAll')}
                    okButtonProps={{
                      danger: true,
                      type: 'primary',
                      loading: host.isEnding,
                      className: 'msettings__end-ok',
                    }}
                    cancelText={t('cancelButton', { defaultValue: 'Cancel' })}
                    onConfirm={host.onEndForAll}
                  >
                    <button
                      type="button"
                      className="msettings__btn is-danger"
                      disabled={host.isEnding}
                    >
                      {t('endForAll')}
                    </button>
                  </Popconfirm>
                </div>
              </Row>
            </>
          ) : null}
        </div>
      </div>
    </Modal>
  );
};
