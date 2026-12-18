import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import {
  CalendarClock,
  Check,
  LogIn,
  MoreHorizontal,
  Pencil,
  Play,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';

import { Dropdown, Modal, Skeleton, message } from '@/shared/antd-imports';
import CustomAvatar from '@/components/CustomAvatar';
import {
  useCancelScheduledMeetingMutation,
  useRespondToScheduledMeetingMutation,
} from '@/api/meetings/meetings.api.service';
import type { IScheduledMeeting } from '@/types/meetings/meetings.types';

const COLORS = ['#722ed1', '#13a8a8', '#fa8c16', '#1677ff', '#eb2f96', '#52c41a'];
const colorOf = (m: IScheduledMeeting) => {
  if (m.project?.color_code) return m.project.color_code;
  let hash = 0;
  for (let i = 0; i < m.id.length; i++) hash = (hash * 31 + m.id.charCodeAt(i)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length];
};

interface ScheduledMeetingsProps {
  meetings: IScheduledMeeting[];
  loading: boolean;
  startingId: string | null;
  onStart: (meeting: IScheduledMeeting) => void;
  onJoin: (roomId: string) => void;
  onEdit: (meeting: IScheduledMeeting) => void;
  onSchedule: () => void;
}

/** Ticks once a minute so "in 25 min" and "Live now" stay true. */
function useMinuteClock() {
  const [now, setNow] = useState(() => dayjs());
  useEffect(() => {
    const id = window.setInterval(() => setNow(dayjs()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** Upcoming meetings by day: host can start, edit, cancel; invitees answer and join once it's live. */
export const ScheduledMeetings: React.FC<ScheduledMeetingsProps> = ({
  meetings,
  loading,
  startingId,
  onStart,
  onJoin,
  onEdit,
  onSchedule,
}) => {
  const { t } = useTranslation('meetings');
  const now = useMinuteClock();
  const [respond] = useRespondToScheduledMeetingMutation();
  const [cancel] = useCancelScheduledMeetingMutation();
  const [modal, modalHolder] = Modal.useModal();

  const dayLabel = (d: dayjs.Dayjs) =>
    d.isSame(now, 'day')
      ? t('todayLabel')
      : d.isSame(now.add(1, 'day'), 'day')
        ? t('tomorrowLabel')
        : d.format('dddd, MMM D');

  const answer = async (m: IScheduledMeeting, response: 'going' | 'not_going') => {
    try {
      await respond({ id: m.id, response }).unwrap();
    } catch {
      message.error(t('participantActionFailed'));
    }
  };

  const confirmCancel = (m: IScheduledMeeting) =>
    modal.confirm({
      title: t('cancelMeetingTitle', { title: m.title }),
      content: m.invitees.length ? t('cancelMeetingBody', { count: m.invitees.length }) : undefined,
      okText: t('cancelMeeting'),
      okButtonProps: { danger: true },
      cancelText: t('keepMeeting'),
      onOk: async () => {
        try {
          await cancel(m.id).unwrap();
          message.success(t('meetingCancelledToast'));
        } catch {
          message.error(t('participantActionFailed'));
        }
      },
    });

  if (loading) {
    return (
      <div className="meet__sched">
        {[1, 2].map(i => (
          <div key={i} className="home-panel meet__mt">
            <Skeleton active title={false} paragraph={{ rows: 2 }} />
          </div>
        ))}
      </div>
    );
  }

  if (!meetings.length) {
    return (
      <div className="meet__none">
        <span className="meet__empty-icon">
          <CalendarClock size={20} />
        </span>
        <div>
          <b>{t('noScheduledTitle')}</b>
          <p>{t('noScheduledShort')}</p>
        </div>
        <button type="button" className="meet__btn" onClick={onSchedule}>
          <CalendarClock size={15} /> {t('scheduleButton')}
        </button>
      </div>
    );
  }

  const groups = new Map<string, IScheduledMeeting[]>();
  meetings.forEach(m => {
    const key = dayjs(m.starts_at).format('YYYY-MM-DD');
    groups.set(key, [...(groups.get(key) ?? []), m]);
  });

  return (
    <div className="meet__sched">
      {modalHolder}
      {[...groups.entries()].map(([key, list]) => (
        <div key={key}>
          <div className="meet__day">{dayLabel(dayjs(key))}</div>
          {list.map(m => {
            const start = dayjs(m.starts_at);
            const end = start.add(m.duration_minutes, 'minute');
            const live = !!m.room_id;
            const soon = !live && start.diff(now, 'minute') <= 60 && start.isAfter(now);
            const happening = !live && !start.isAfter(now) && end.isAfter(now);
            const people = [m.host, ...m.invitees.filter(i => i.user_id !== m.host.user_id)];
            const shown = people.slice(0, 4);
            const more = people.length - shown.length;
            const sub = [
              m.is_host ? t('hostedByYou') : t('hostedBy', { name: m.host.name }),
              m.project?.name,
              m.repeat ? t(`repeatsEvery_${m.repeat}`, { day: start.format('dddd') }) : null,
            ]
              .filter(Boolean)
              .join(' · ');
            const going = m.invitees.filter(i => i.response === 'going').length;

            return (
              <div key={m.id} className={`home-panel meet__mt${live ? ' is-live' : ''}`}>
                <div className="meet__when">
                  <b>{start.format('HH:mm')}</b>
                  <span>
                    {m.duration_minutes < 60
                      ? t('minutesShort', { count: m.duration_minutes })
                      : t('hoursShort', { count: m.duration_minutes / 60 })}
                  </span>
                </div>
                <span className="meet__bar" style={{ background: colorOf(m) }} />
                <div className="meet__mt-body">
                  <div className="meet__what">
                    <div className="meet__what-title" title={m.title}>
                      {m.title}
                      {m.repeat ? <Repeat size={13} className="meet__what-repeat" /> : null}
                    </div>
                    <div className="meet__what-sub">{sub}</div>
                  </div>
                  <div className="meet__mt-foot">
                    <div className="meet__stack" title={people.map(p => p.name).join(', ')}>
                      {shown.map(p => (
                        <span
                          key={p.user_id}
                          className={'response' in p && p.response === 'not_going' ? 'is-no' : ''}
                        >
                          <CustomAvatar
                            avatarName={p.name || '?'}
                            avatarUrl={p.avatar_url ?? undefined}
                            size={26}
                          />
                        </span>
                      ))}
                      {more > 0 ? <span className="meet__stack-more">+{more}</span> : null}
                    </div>
                    {live ? (
                      <span className="meet__pill is-live">
                        <i /> {t('liveNow')}
                      </span>
                    ) : soon ? (
                      <span className="meet__pill is-soon">
                        {t('inMinutes', { count: Math.max(1, start.diff(now, 'minute')) })}
                      </span>
                    ) : happening ? (
                      <span className="meet__pill is-soon">{t('startingNow')}</span>
                    ) : m.is_host && m.invitees.length ? (
                      <span className="meet__pill">
                        {t('goingCount', { going, total: m.invitees.length })}
                      </span>
                    ) : null}

                    <div className="meet__mt-acts">
                      {live ? (
                        <button
                          type="button"
                          className="meet__act is-primary"
                          onClick={() => onJoin(m.room_id as string)}
                        >
                          <LogIn size={15} />{' '}
                          {m.is_host
                            ? t('enterRoomButton', { defaultValue: 'Enter Room' })
                            : t('joinNowButton')}
                        </button>
                      ) : m.is_host ? (
                        <button
                          type="button"
                          className="meet__act is-primary"
                          disabled={startingId === m.id}
                          onClick={() => onStart(m)}
                        >
                          <Play size={14} fill="currentColor" /> {t('startButton')}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={`meet__act${m.my_response === 'going' ? ' is-yes' : ''}`}
                            aria-pressed={m.my_response === 'going'}
                            onClick={() => void answer(m, 'going')}
                          >
                            <Check size={14} /> {t('going')}
                          </button>
                          <button
                            type="button"
                            className={`meet__act${m.my_response === 'not_going' ? ' is-no' : ''}`}
                            aria-pressed={m.my_response === 'not_going'}
                            onClick={() => void answer(m, 'not_going')}
                          >
                            <X size={14} /> {t('notGoing')}
                          </button>
                        </>
                      )}
                      {m.is_host ? (
                        <Dropdown
                          trigger={['click']}
                          placement="bottomRight"
                          menu={{
                            items: [
                              { key: 'edit', icon: <Pencil size={14} />, label: t('editMeeting') },
                              { type: 'divider' },
                              {
                                key: 'cancel',
                                icon: <Trash2 size={14} />,
                                label: t('cancelMeeting'),
                                danger: true,
                              },
                            ],
                            onClick: ({ key }) => (key === 'edit' ? onEdit(m) : confirmCancel(m)),
                          }}
                        >
                          <button
                            type="button"
                            className="meet__dots"
                            aria-label={t('moreFor', { name: m.title })}
                          >
                            <MoreHorizontal size={16} />
                          </button>
                        </Dropdown>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};
