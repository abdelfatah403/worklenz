import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { Clock, Link2, Play, Video } from 'lucide-react';

import { Button, Modal, Switch, theme } from '@/shared/antd-imports';

const LENGTHS = [30, 60, 120, 180, 240];
const SUGGESTIONS = ['nameQuickSync', 'nameStandup', 'namePairing', 'nameDesignReview'] as const;
const COPY_LINK_KEY = 'worklenz.meetings.copyLinkOnStart';

interface StartMeetingModalProps {
  open: boolean;
  starting: boolean;
  onStart: (title: string, minutes: number, copyLink: boolean) => void;
  onClose: () => void;
}

/** "Start a meeting": a name and a length, then straight into the room. Same build as the Schedule window. */
export const StartMeetingModal: React.FC<StartMeetingModalProps> = props => (
  <Modal
    open={props.open}
    onCancel={props.onClose}
    footer={null}
    title={null}
    width={520}
    destroyOnHidden
    className="sched-modal sched-modal--plan"
    styles={{ content: { padding: 0, overflow: 'hidden' } }}
  >
    {/* Mounted fresh each time it opens, so the name starts empty. */}
    <StartForm {...props} />
  </Modal>
);

const readCopyLink = () => {
  try {
    return localStorage.getItem(COPY_LINK_KEY) === 'true';
  } catch {
    return false;
  }
};

const StartForm: React.FC<StartMeetingModalProps> = ({ starting, onStart, onClose }) => {
  const { t } = useTranslation('meetings');
  const { token } = theme.useToken();
  // The window's own focus handling wins over autoFocus, so put the cursor in the name once it's open.
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const id = window.setTimeout(() => nameRef.current?.focus(), 120);
    return () => window.clearTimeout(id);
  }, []);
  const [title, setTitle] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [copyLink, setCopyLink] = useState(readCopyLink);
  const [tried, setTried] = useState(false);
  // Keeps "Now → 11:42" right while the window stays open.
  const [now, setNow] = useState(() => dayjs());
  useEffect(() => {
    const id = window.setInterval(() => setNow(dayjs()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const name = title.replace(/\s+/g, ' ').trim();
  const endsAt = now.add(minutes, 'minute').format('HH:mm');
  const lengthLabel = (m: number) =>
    m < 60 ? t('minutesShort', { count: m }) : t('hoursShort', { count: m / 60 });

  const submit = () => {
    setTried(true);
    if (name && !starting) onStart(name.slice(0, 120), minutes, copyLink);
  };

  const toggleCopyLink = (on: boolean) => {
    setCopyLink(on);
    try {
      localStorage.setItem(COPY_LINK_KEY, String(on));
    } catch {
      // Private mode: the choice just isn't remembered.
    }
  };

  return (
    <div
      className="plan plan--start"
      style={
        {
          '--sched-track': token.colorFillTertiary,
          '--plan-line': token.colorSplit,
          '--plan-foot': token.colorFillQuaternary,
          '--plan-text': token.colorText,
          '--plan-muted': token.colorTextTertiary,
        } as React.CSSProperties
      }
    >
      <header className="plan__top">
        <span className="plan__icon" aria-hidden>
          <Video size={20} />
        </span>
        <div>
          <h3>{t('startMeetingTitle')}</h3>
          <p>{t('startMeetingLead')}</p>
        </div>
      </header>

      <input
        ref={nameRef}
        className={`plan__name${tried && !name ? ' is-error' : ''}`}
        value={title}
        maxLength={120}
        autoFocus
        placeholder={t('meetingNamePlaceholder')}
        aria-label={t('scheduleName')}
        onChange={e => setTitle(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') submit();
        }}
      />
      <div className="plan__suggest">
        {SUGGESTIONS.map(key => (
          <button key={key} type="button" onClick={() => setTitle(t(key))}>
            {t(key)}
          </button>
        ))}
      </div>

      <div className="plan__rows">
        <section className="plan__row" aria-label={t('scheduleLength')}>
          <Clock size={18} className="plan__row-icon" />
          <div className="plan__row-body">
            <div className="plan__chips" role="radiogroup">
              {LENGTHS.map(m => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={minutes === m}
                  className={`plan__chip${minutes === m ? ' is-on' : ''}`}
                  onClick={() => setMinutes(m)}
                >
                  {lengthLabel(m)}
                </button>
              ))}
            </div>
            <div className="plan__note">{t('startEndsNote', { time: endsAt })}</div>
          </div>
        </section>

        <section className="plan__row">
          <Link2 size={18} className="plan__row-icon" />
          <div className="plan__row-body">
            <label className="plan__toggle is-first">
              <Switch size="small" checked={copyLink} onChange={toggleCopyLink} />
              {t('copyLinkOnStart')}
            </label>
          </div>
        </section>
      </div>

      <footer className="plan__foot">
        <div className="plan__sum">
          <b>{name ? `${name} · ${lengthLabel(minutes)}` : lengthLabel(minutes)}</b>
          <span>{t('endsAtTime', { time: endsAt })}</span>
        </div>
        <Button onClick={onClose}>{t('cancelButton', { defaultValue: 'Cancel' })}</Button>
        <Button
          type="primary"
          className="plan__go"
          loading={starting}
          icon={<Play size={13} fill="currentColor" />}
          onClick={submit}
        >
          {t('startNowButton')}
        </Button>
      </footer>
    </div>
  );
};
