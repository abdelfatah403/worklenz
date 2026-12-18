import React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Check, Clock, Lock, MessageSquareText, RotateCcw, X } from 'lucide-react';

import { IMeetingSummary } from '@/types/meetings/meetings.types';
import { useMeetingMinutes } from './meetingTimeUtils';
import { initials, personColor } from './room/participantInfo';
import './room/meeting-room.css';

interface WaitingApprovalCardProps {
  meeting: IMeetingSummary;
  isRequesting: boolean;
  isCancelling: boolean;
  onBack: () => void;
  onCancelRequest: () => void;
  onRequestAgain: () => void;
}

type Outcome = 'waiting' | 'declined' | 'locked' | 'approved';

/** After knocking: the host's face, where things stand, their note, and what you can do. */
export const WaitingApprovalCard: React.FC<WaitingApprovalCardProps> = ({
  meeting,
  isRequesting,
  isCancelling,
  onBack,
  onCancelRequest,
  onRequestAgain,
}) => {
  const { t } = useTranslation('meetings');
  const time = useMeetingMinutes(meeting.expires_at);
  const host = meeting.admin_name || '';
  const hostFirst = host.split(' ')[0] || host;

  const outcome: Outcome =
    meeting.my_join_status === 'approved'
      ? 'approved'
      : meeting.my_join_status === 'rejected'
        ? meeting.locked
          ? 'locked'
          : 'declined'
        : 'waiting';

  return (
    <div className="room knock">
      <header className="knock__bar">
        <button type="button" className="room__pill" onClick={onBack}>
          <ArrowLeft size={16} /> {t('backToMeetingsButton', { defaultValue: 'Back to Rooms' })}
        </button>
        <span className="room__pill is-quiet knock__time">
          <Clock size={14} /> {t('endsInMinutes', { count: time.minutesLeft })}
        </span>
      </header>

      <div className="knock__body" role="status" aria-live="polite">
        {outcome === 'waiting' ? (
          <span className="knock__ring">
            <span
              className="knock__face"
              style={{ background: personColor(meeting.admin_user_id) }}
            >
              {meeting.admin_avatar_url ? (
                <img src={meeting.admin_avatar_url} alt="" />
              ) : (
                initials(host)
              )}
            </span>
          </span>
        ) : (
          <span className={`knock__badge is-${outcome}`} aria-hidden>
            {outcome === 'approved' ? (
              <Check size={22} />
            ) : outcome === 'locked' ? (
              <Lock size={22} />
            ) : (
              <X size={22} />
            )}
          </span>
        )}

        <h1>
          {outcome === 'waiting'
            ? t('waitingForHost', { name: hostFirst })
            : outcome === 'approved'
              ? t('knockApproved')
              : outcome === 'locked'
                ? t('knockLocked')
                : t('knockDeclined', { name: hostFirst })}
        </h1>
        <p>
          {outcome === 'waiting'
            ? t('waitingForHostBody', { title: meeting.title, name: hostFirst })
            : outcome === 'approved'
              ? t('openingCall')
              : outcome === 'locked'
                ? t('knockLockedBody')
                : t('knockDeclinedBody')}
        </p>

        {outcome === 'waiting' ? (
          <ol className="knock__steps">
            <li className="is-done">
              <Check size={12} /> {t('stepAsked')}
            </li>
            <li className="is-now">
              <i /> {t('stepHostDeciding')}
            </li>
            <li>{t('stepJoin')}</li>
          </ol>
        ) : null}

        {outcome === 'waiting' && meeting.waiting_note ? (
          <div className="knock__note">
            <small>
              <MessageSquareText size={12} /> {t('noteFromHost', { name: hostFirst })}
            </small>
            {meeting.waiting_note}
          </div>
        ) : null}

        {outcome !== 'approved' ? (
          <div className="knock__actions">
            <button type="button" className="knock__btn" onClick={onBack}>
              {t('backToMeetingsButton', { defaultValue: 'Back to Rooms' })}
            </button>
            {outcome === 'waiting' ? (
              <button
                type="button"
                className="knock__btn is-danger"
                disabled={isCancelling}
                onClick={onCancelRequest}
              >
                {t('cancelRequestButton', { defaultValue: 'Cancel Request' })}
              </button>
            ) : outcome === 'declined' ? (
              <button
                type="button"
                className="knock__btn is-primary"
                disabled={isRequesting}
                onClick={onRequestAgain}
              >
                <RotateCcw size={14} /> {t('askAgain')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};
