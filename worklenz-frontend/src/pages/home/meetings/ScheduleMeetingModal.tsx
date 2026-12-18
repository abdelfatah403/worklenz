import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs, { Dayjs } from 'dayjs';
import { Bell, CalendarDays, ChevronDown, Clock, Plus, Users, X } from 'lucide-react';

import {
  Button,
  DatePicker,
  Dropdown,
  Input,
  Modal,
  Select,
  Switch,
  TimePicker,
  message,
  theme,
} from '@/shared/antd-imports';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { useGetProjectsByTeamQuery } from '@/api/home-page/home-page.api.service';
import {
  useScheduleMeetingMutation,
  useUpdateScheduledMeetingMutation,
} from '@/api/meetings/meetings.api.service';
import type {
  IScheduledMeeting,
  IScheduleMeetingRequest,
  ScheduleRepeat,
} from '@/types/meetings/meetings.types';
import { useAuthService } from '@/hooks/useAuth';
import CustomAvatar from '@/components/CustomAvatar';

interface Person {
  user_id: string;
  name: string;
  avatar_url?: string | null;
}

interface ScheduleMeetingModalProps {
  open: boolean;
  /** Edit this meeting instead of scheduling a new one. */
  meeting?: IScheduledMeeting | null;
  initialTitle?: string;
  initialMinutes?: number;
  /** saved: true after scheduling or saving, false when closed without it. */
  onClose: (saved: boolean) => void;
}

const LENGTHS = [30, 60, 120, 240];
const REMINDERS = [0, 5, 15, 60, 1440];
const REPEATS: (ScheduleRepeat | 'once')[] = ['once', 'daily', 'weekdays', 'weekly'];
const MIN_LENGTH = 5;
const MAX_LENGTH = 720;

/** The next round quarter hour, at least 15 minutes ahead. */
const nextSlot = () => {
  const now = dayjs().add(15, 'minute');
  return now
    .minute(Math.ceil(now.minute() / 15) * 15)
    .second(0)
    .millisecond(0);
};

/** Schedule (or edit) a meeting: one column of rows (when, who, reminder), extras folded away. */
export const ScheduleMeetingModal: React.FC<ScheduleMeetingModalProps> = props => {
  return (
    <Modal
      open={props.open}
      onCancel={() => props.onClose(false)}
      footer={null}
      title={null}
      width={560}
      destroyOnHidden
      className="sched-modal sched-modal--plan"
      styles={{ content: { padding: 0, overflow: 'hidden' } }}
    >
      {/* Mounted fresh each time the window opens, so the form starts from the meeting or the defaults. */}
      <ScheduleForm {...props} />
    </Modal>
  );
};

const ScheduleForm: React.FC<ScheduleMeetingModalProps> = ({
  open,
  meeting,
  initialTitle,
  initialMinutes,
  onClose,
}) => {
  const { token } = theme.useToken();
  const { t } = useTranslation('meetings');
  const auth = useAuthService();
  const myUserId = auth.getCurrentSession()?.id;
  const [schedule, { isLoading: creating }] = useScheduleMeetingMutation();
  const [update, { isLoading: saving }] = useUpdateScheduledMeetingMutation();
  const { data: projectsData } = useGetProjectsByTeamQuery(undefined, { skip: !open });

  const [start] = useState(() => (meeting ? dayjs(meeting.starts_at) : nextSlot()));
  // The window's own focus handling wins over autoFocus, so put the cursor in the name once it's open.
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const id = window.setTimeout(() => nameRef.current?.focus(), 120);
    return () => window.clearTimeout(id);
  }, []);
  const [title, setTitle] = useState(meeting?.title ?? initialTitle ?? '');
  const [agenda, setAgenda] = useState(meeting?.description ?? '');
  const [day, setDay] = useState<Dayjs>(start);
  const [time, setTime] = useState<Dayjs>(start);
  const [minutes, setMinutes] = useState(meeting?.duration_minutes ?? initialMinutes ?? 60);
  const [repeat, setRepeat] = useState<ScheduleRepeat | 'once'>(meeting?.repeat ?? 'once');
  const [reminder, setReminder] = useState(meeting?.reminder_minutes ?? 15);
  const [invitees, setInvitees] = useState<string[]>(meeting?.invitees.map(i => i.user_id) ?? []);
  const [projectId, setProjectId] = useState<string | undefined>(meeting?.project?.id);
  const [skipKnock, setSkipKnock] = useState(meeting?.skip_knock ?? true);
  const [showExtras, setShowExtras] = useState(!!(meeting?.project || meeting?.description));
  const [people, setPeople] = useState<Person[]>([]);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    // The /all list (also used for task assignees) is the one that carries user ids;
    // it already leaves out inactive members.
    teamMembersApiService
      .getAll()
      .then(res => {
        const list = (res.body ?? [])
          .filter(m => m.user_id && !m.is_pending && !m.is_guest && m.user_id !== myUserId)
          .map(m => ({
            user_id: m.user_id as string,
            name: m.name || m.email || '',
            avatar_url: m.avatar_url,
          }));
        setPeople(list);
      })
      .catch(() => setPeople([]));
  }, [open, myUserId]);

  const startsAt = useMemo(
    () => day.hour(time.hour()).minute(time.minute()).second(0).millisecond(0),
    [day, time]
  );
  const endsAt = startsAt.add(minutes, 'minute');
  const inPast = repeat === 'once' && endsAt.isBefore(dayjs());

  // Quick days: today, tomorrow and the day after; anything else comes from the picker.
  const today = dayjs().startOf('day');
  const quickDays = [0, 1, 2].map(n => today.add(n, 'day'));
  const onQuickDay = quickDays.some(d => d.isSame(day, 'day'));
  const quickDayLabel = (d: Dayjs, n: number) =>
    n === 0 ? t('dayToday') : n === 1 ? t('dayTomorrow') : d.format('ddd D');

  const setEnd = (end: Dayjs) => {
    const startMin = time.hour() * 60 + time.minute();
    const endMin = end.hour() * 60 + end.minute();
    const diff = endMin - startMin;
    if (diff >= MIN_LENGTH) setMinutes(Math.min(diff, MAX_LENGTH));
  };

  const submit = async () => {
    setTried(true);
    const name = title.replace(/\s+/g, ' ').trim();
    if (!name || inPast) return;
    const body: IScheduleMeetingRequest = {
      title: name.slice(0, 120),
      description: agenda.trim() || null,
      starts_at: startsAt.toISOString(),
      duration_minutes: minutes,
      repeat: repeat === 'once' ? null : repeat,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      reminder_minutes: reminder,
      skip_knock: skipKnock,
      invitee_user_ids: invitees,
      project_id: projectId ?? null,
    };
    try {
      const res = meeting
        ? await update({ id: meeting.id, body }).unwrap()
        : await schedule(body).unwrap();
      if (!res.done) throw new Error(res.message);
      message.success(
        meeting
          ? t('scheduleSaved')
          : invitees.length
            ? t('scheduledAndInvited', { count: invitees.length })
            : t('scheduled')
      );
      onClose(true);
    } catch (error) {
      const msg = (error as { data?: { message?: string } })?.data?.message;
      message.error(msg || t('scheduleFailed'));
    }
  };

  const lengthLabel = (m: number) =>
    m < 60 ? t('minutesShort', { count: m }) : t('hoursShort', { count: m / 60 });
  const reminderLabel = (m: number) =>
    m === 0
      ? t('remindAtStart')
      : m === 1440
        ? t('remindDayBefore')
        : m === 60
          ? t('remindHourBefore')
          : t('remindMinutesBefore', { count: m });
  const repeatLabel = (r: ScheduleRepeat | 'once') =>
    r === 'once' ? t('repeatNone') : t(`repeat_${r}`);
  const byId = (id: string) => people.find(p => p.user_id === id);

  return (
    <div
      className="plan"
      style={
        {
          '--sched-on': token.colorBgElevated,
          '--sched-track': token.colorFillTertiary,
          '--plan-line': token.colorSplit,
          '--plan-foot': token.colorFillQuaternary,
          '--plan-text': token.colorText,
          '--plan-muted': token.colorTextTertiary,
          '--plan-border': token.colorBorder,
        } as React.CSSProperties
      }
    >
      <header className="plan__top">
        <span className="plan__icon" aria-hidden>
          <CalendarDays size={20} />
        </span>
        <div>
          <h3>{meeting ? t('editScheduledTitle') : t('scheduleTitle')}</h3>
          <p>{t('scheduleLead')}</p>
        </div>
      </header>

      <input
        ref={nameRef}
        className={`plan__name${tried && !title.trim() ? ' is-error' : ''}`}
        value={title}
        maxLength={120}
        autoFocus
        placeholder={t('meetingNamePlaceholder')}
        aria-label={t('scheduleName')}
        onChange={e => setTitle(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') void submit();
        }}
      />

      <div className="plan__rows">
        {/* When */}
        <section className="plan__row" aria-label={t('whenLabel')}>
          <Clock size={18} className="plan__row-icon" />
          <div className="plan__row-body">
            <div className="plan__chips">
              {quickDays.map((d, n) => (
                <button
                  key={n}
                  type="button"
                  className={`plan__chip${d.isSame(day, 'day') ? ' is-on' : ''}`}
                  onClick={() => setDay(d)}
                >
                  {quickDayLabel(d, n)}
                </button>
              ))}
              <DatePicker
                value={onQuickDay ? null : day}
                allowClear={false}
                format="ddd, MMM D"
                placeholder={t('pickDay')}
                suffixIcon={<CalendarDays size={14} />}
                className={`plan__daypick${onQuickDay ? '' : ' is-on'}`}
                disabledDate={d => d.isBefore(dayjs(), 'day')}
                onChange={d => d && setDay(d)}
              />
            </div>

            <div className="plan__times">
              <TimePicker
                value={time}
                allowClear={false}
                format="HH:mm"
                minuteStep={5}
                needConfirm={false}
                suffixIcon={null}
                className="plan__time"
                status={tried && inPast ? 'error' : undefined}
                aria-label={t('scheduleTime')}
                onChange={d => d && setTime(d)}
              />
              <span className="plan__arrow" aria-hidden>
                →
              </span>
              <TimePicker
                value={endsAt}
                allowClear={false}
                format="HH:mm"
                minuteStep={5}
                needConfirm={false}
                suffixIcon={null}
                className="plan__time"
                aria-label={t('endTimeLabel')}
                onChange={d => d && setEnd(d)}
              />
              <div className="plan__chips plan__lengths" role="radiogroup">
                {LENGTHS.map(m => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={minutes === m}
                    className={`plan__chip is-small${minutes === m ? ' is-soft' : ''}`}
                    onClick={() => setMinutes(m)}
                  >
                    {lengthLabel(m)}
                  </button>
                ))}
              </div>
            </div>

            <div className="plan__note">
              {startsAt.format('ddd, MMM D')} · {startsAt.format('HH:mm')}–{endsAt.format('HH:mm')}{' '}
              ·{' '}
              <Dropdown
                trigger={['click']}
                menu={{
                  selectable: true,
                  selectedKeys: [repeat],
                  items: REPEATS.map(r => ({ key: r, label: repeatLabel(r) })),
                  onClick: ({ key }) => setRepeat(key as ScheduleRepeat | 'once'),
                }}
              >
                <button type="button" className="plan__repeat">
                  {repeat === 'once'
                    ? t('repeatNone')
                    : t(`repeatsEvery_${repeat}`, { day: startsAt.format('dddd') })}
                  <ChevronDown size={13} />
                </button>
              </Dropdown>
            </div>
            {tried && inPast ? <p className="sched__error">{t('timeInPast')}</p> : null}
          </div>
        </section>

        {/* People */}
        <section className="plan__row" aria-label={t('peopleLabel')}>
          <Users size={18} className="plan__row-icon" />
          <div className="plan__row-body">
            <div className="plan__people">
              <Select
                mode="multiple"
                variant="borderless"
                value={invitees}
                onChange={setInvitees}
                placeholder={t('addPeople')}
                optionFilterProp="label"
                className="plan__picker"
                popupMatchSelectWidth={280}
                suffixIcon={null}
                options={people.map(p => ({ value: p.user_id, label: p.name }))}
                tagRender={({ value, onClose: remove }) => {
                  const person = byId(value as string);
                  return (
                    <span className="plan__person" onMouseDown={e => e.preventDefault()}>
                      <CustomAvatar
                        avatarName={person?.name || '?'}
                        avatarUrl={person?.avatar_url ?? undefined}
                        size={24}
                      />
                      {person?.name ?? '…'}
                      <button
                        type="button"
                        aria-label={t('removePerson', { name: person?.name ?? '' })}
                        onClick={remove}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  );
                }}
                optionRender={option => {
                  const person = byId(option.value as string);
                  return (
                    <span className="sched__person">
                      <CustomAvatar
                        avatarName={person?.name || '?'}
                        avatarUrl={person?.avatar_url ?? undefined}
                        size={20}
                      />
                      {option.label}
                    </span>
                  );
                }}
              />
              {people.length && invitees.length < people.length ? (
                <button
                  type="button"
                  className="plan__chip is-outline"
                  onClick={() => setInvitees(people.map(p => p.user_id))}
                >
                  {t('wholeTeam')}
                </button>
              ) : null}
            </div>
            <label className="plan__toggle">
              <Switch size="small" checked={skipKnock} onChange={setSkipKnock} />
              {t('invitedSkipKnock')}
            </label>
          </div>
        </section>

        {/* Reminder */}
        <section className="plan__row" aria-label={t('remindEveryone')}>
          <Bell size={18} className="plan__row-icon" />
          <div className="plan__row-body">
            <div className="plan__chips" role="radiogroup">
              {REMINDERS.map(m => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={reminder === m}
                  className={`plan__chip${reminder === m ? ' is-on' : ''}`}
                  onClick={() => setReminder(m)}
                >
                  {reminderLabel(m)}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Project and agenda, folded until needed */}
        <section className="plan__row">
          <Plus size={18} className="plan__row-icon" />
          <div className="plan__row-body">
            {showExtras ? (
              <div className="plan__extras">
                <Select
                  allowClear
                  showSearch
                  value={projectId}
                  onChange={setProjectId}
                  placeholder={t('linkToProjectPlaceholder')}
                  aria-label={t('linkToProject')}
                  optionFilterProp="label"
                  options={(projectsData?.body ?? [])
                    .filter(p => p.id)
                    .map(p => ({ value: p.id as string, label: p.name as string }))}
                />
                <Input.TextArea
                  value={agenda}
                  maxLength={1000}
                  autoSize={{ minRows: 2, maxRows: 5 }}
                  placeholder={t('agendaPlaceholder')}
                  aria-label={t('agendaLabel')}
                  onChange={e => setAgenda(e.target.value)}
                />
              </div>
            ) : (
              <button type="button" className="plan__more" onClick={() => setShowExtras(true)}>
                {t('addProjectOrAgenda')}
              </button>
            )}
          </div>
        </section>
      </div>

      <footer className="plan__foot">
        <div className="plan__sum">
          <b>
            {t('summaryWhen', {
              day: startsAt.format('ddd, MMM D'),
              time: startsAt.format('HH:mm'),
            })}
          </b>
          <span>
            {invitees.length ? `${t('invitedCount', { count: invitees.length })} · ` : ''}
            {reminder === 0
              ? t('summaryRemindAtStart')
              : t('summaryRemindBefore', { time: reminderLabel(reminder) })}
          </span>
        </div>
        <Button onClick={() => onClose(false)}>
          {t('cancelButton', { defaultValue: 'Cancel' })}
        </Button>
        <Button
          type="primary"
          className="plan__go"
          loading={creating || saving}
          onClick={() => void submit()}
        >
          {meeting
            ? t('saveChanges')
            : invitees.length
              ? t('scheduleAndInvite')
              : t('scheduleButton')}
        </Button>
      </footer>
    </div>
  );
};
