import { lineDirection } from '@/utils/text-direction';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { useTranslation } from 'react-i18next';
import { message, Tooltip } from '@/shared/antd-imports';
import { ChevronLeft, ChevronRight, Palmtree, Plus, Video } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGetScheduledMeetingsQuery } from '@/api/meetings/meetings.api.service';
import type { IScheduledMeeting } from '@/types/meetings/meetings.types';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import homePageApi, {
  useGetClientsLookupQuery,
  useGetProjectsByTeamQuery,
  useGetTasksByDateRangeQuery,
} from '@/api/home-page/home-page.api.service';
import { useFetchTimeOffQuery, TimeOffEntry } from '@/api/schedule/scheduleApi';
import { setHomeTasksConfig } from '@/features/home-page/home-page.slice';
import { fetchTask, setSelectedTaskId, setShowTaskDrawer } from '@/features/task-drawer/task-drawer.slice';
import { setProjectId } from '@/features/project/project.slice';
import { isHomeAssignedGroup, type HomeAssignedGroup } from '@/features/home-page/homePreferences.slice';
import { IHomeCalendarTask } from '@/types/home/home-page.types';
import type { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import HomeAddTaskModal from '@/pages/home/task-list/HomeAddTaskModal';
import { StatusRing, type StatusRingState } from '@/pages/home/home-widgets/StatusRing';
import { useSetTaskDeadline } from '@/components/home-tasks/taskDatePicker/useSetTaskDeadline';
import { decodeHtmlEntities } from '@/utils/html-entities';
import MultiSelectFilterDropdown from './MultiSelectFilterDropdown';
import './homeCalendar.css';
import './home-calendar-v2.css';

dayjs.extend(isoWeek);

type CalendarViewType = 'month' | 'week' | 'year';

/** Tasks a month day shows before "+N more". */
const DAY_LIMIT = 3;
/** After a drop, how long to wait before reloading from the server (it answers over the socket). */
const SETTLE_MS = 1500;
const KEY = 'YYYY-MM-DD';

interface HomeCalendarProps {
  onTimeOffClick?: (entry: TimeOffEntry) => void;
  /** Opens the time-off window for a new entry. */
  onAddTimeOff?: () => void;
}

const ringOf = (task: IHomeCalendarTask): StatusRingState =>
  task.is_completed ? 'done' : task.is_doing ? 'doing' : 'todo';

/**
 * The Home calendar: real tasks on their deadlines (month, week or year), the chosen day's tasks
 * beside the month, time off as a band across its days, and tasks dragged from day to day.
 */
const HomeCalendar: React.FC<HomeCalendarProps> = ({ onTimeOffClick, onAddTimeOff }) => {
  const { t, i18n } = useTranslation('home');
  const dispatch = useAppDispatch();
  const currentSession = useAuthService().getCurrentSession();
  const { homeTasksConfig } = useAppSelector(state => state.homePageReducer);
  const setDeadline = useSetTaskDeadline();

  const [calView, setCalView] = useState<CalendarViewType>('month');
  const [cursor, setCursor] = useState<Dayjs>(() => homeTasksConfig.selected_date || dayjs());
  const [selectedDay, setSelectedDay] = useState<Dayjs>(() => homeTasksConfig.selected_date || dayjs());
  const [filterStatuses, setFilterStatuses] = useState<string[]>([]);
  const [filterClients, setFilterClients] = useState<string[]>([]);
  const [filterProjects, setFilterProjects] = useState<string[]>([]);
  const [modalDate, setModalDate] = useState<Dayjs | null | undefined>(undefined);
  /** Deadlines moved here and not yet confirmed by a reload: task id → day. */
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [dragOverDay, setDragOverDay] = useState<string | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settleTimer.current), []);

  const today = dayjs();
  const locale = i18n.language;

  const rangeStart = useMemo(() => {
    if (calView === 'year') return cursor.startOf('year');
    if (calView === 'week') return cursor.startOf('isoWeek');
    return cursor.startOf('month').startOf('isoWeek');
  }, [calView, cursor]);
  const rangeEnd = useMemo(() => {
    if (calView === 'year') return cursor.endOf('year');
    if (calView === 'week') return cursor.endOf('isoWeek');
    return cursor.endOf('month').endOf('isoWeek');
  }, [calView, cursor]);

  const { data: tasksData, isFetching } = useGetTasksByDateRangeQuery(
    {
      start_date: rangeStart.format(KEY),
      end_date: rangeEnd.format(KEY),
      group_by: homeTasksConfig.tasks_group_by || 0,
      time_zone: homeTasksConfig.time_zone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    { refetchOnMountOrArgChange: true }
  );
  // The reload after a drop has the new deadlines: the local ones are no longer needed.
  useEffect(() => {
    if (!isFetching) setMoved({});
  }, [tasksData, isFetching]);

  const { data: timeOffData } = useFetchTimeOffQuery(
    {
      teamMemberId: currentSession?.team_member_id || '',
      startDate: rangeStart.format(KEY),
      endDate: rangeEnd.format(KEY),
    },
    { skip: !currentSession?.team_member_id, refetchOnMountOrArgChange: true }
  );
  const timeOffEntries = useMemo(() => timeOffData?.body || [], [timeOffData]);

  // Scheduled meetings the user hosts or is invited to, on each day they happen.
  const navigate = useNavigate();
  const { data: meetingsData } = useGetScheduledMeetingsQuery(
    { from: rangeStart.startOf('day').toISOString(), to: rangeEnd.endOf('day').toISOString() },
    { refetchOnMountOrArgChange: true }
  );
  const meetingsByDay = useMemo(() => {
    const map = new Map<string, { meeting: IScheduledMeeting; at: Dayjs }[]>();
    (meetingsData?.body || []).forEach(meeting =>
      (meeting.occurrences || [meeting.starts_at]).forEach(iso => {
        const at = dayjs(iso);
        const key = at.format(KEY);
        map.set(key, [...(map.get(key) || []), { meeting, at }]);
      })
    );
    map.forEach(list => list.sort((a, b) => a.at.valueOf() - b.at.valueOf()));
    return map;
  }, [meetingsData]);
  const openMeeting = useCallback(
    (meeting: IScheduledMeeting) =>
      navigate(meeting.room_id ? `/worklenz/home/meetings/${meeting.room_id}` : '/worklenz/home/meetings?tab=scheduled'),
    [navigate]
  );
  const renderMeeting = ({ meeting, at }: { meeting: IScheduledMeeting; at: Dayjs }, wide = false) => (
    <button
      type="button"
      key={`${meeting.id}-${at.valueOf()}`}
      className={`hcal-meet${wide ? ' is-wide' : ''}${meeting.room_id ? ' is-live' : ''}`}
      title={`${at.format('HH:mm')} ${meeting.title}`}
      onClick={event => {
        event.stopPropagation();
        openMeeting(meeting);
      }}
    >
      <Video size={12} />
      <span className="hcal-meet__time">{at.format('HH:mm')}</span>
      <span className="hcal-meet__title">{meeting.title}</span>
    </button>
  );
  const timeOffByDate = useMemo(() => {
    const map = new Map<string, TimeOffEntry[]>();
    timeOffEntries.forEach(entry => {
      let day = dayjs(entry.start_date);
      const end = dayjs(entry.end_date);
      while (day.isBefore(end, 'day') || day.isSame(end, 'day')) {
        const key = day.format(KEY);
        map.set(key, [...(map.get(key) || []), entry]);
        day = day.add(1, 'day');
      }
    });
    return map;
  }, [timeOffEntries]);

  const { data: projectsData, isFetching: projectsLoading } = useGetProjectsByTeamQuery();
  const { data: clientsData, isFetching: clientsLoading } = useGetClientsLookupQuery();
  const clientOptions = useMemo(
    () =>
      (clientsData?.body || [])
        .filter(client => client.id && client.name)
        .map(client => ({ value: client.id as string, label: decodeHtmlEntities(client.name as string) })),
    [clientsData]
  );
  const projectOptions = useMemo(
    () =>
      (projectsData?.body || [])
        .filter(project => project.id && project.name)
        .map(project => ({
          value: project.id as string,
          label: decodeHtmlEntities(project.name as string),
          color: project.color_code,
        })),
    [projectsData]
  );
  const statusOptions = useMemo(
    () => [
      { value: 'todo', label: t('tasks.todo', { defaultValue: 'Todo' }) },
      { value: 'doing', label: t('tasks.doing', { defaultValue: 'Doing' }) },
      { value: 'done', label: t('tasks.done', { defaultValue: 'Done' }) },
    ],
    [t]
  );
  const hasFilters = filterStatuses.length > 0 || filterClients.length > 0 || filterProjects.length > 0;

  const tasks = useMemo(() => {
    return (tasksData?.body || [])
      .map(task => (moved[task.id] ? { ...task, end_date: moved[task.id] } : task))
      .filter(task => {
        if (filterStatuses.length && !filterStatuses.includes(ringOf(task) === 'done' ? 'done' : ringOf(task))) return false;
        if (filterClients.length && !filterClients.includes(task.client_id || '')) return false;
        if (filterProjects.length && !filterProjects.includes(task.project_id || '')) return false;
        return true;
      });
  }, [tasksData, moved, filterStatuses, filterClients, filterProjects]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, IHomeCalendarTask[]>();
    tasks.forEach(task => {
      if (!task.end_date) return;
      const key = dayjs(task.end_date).format(KEY);
      map.set(key, [...(map.get(key) || []), task]);
    });
    // Open tasks first, then done; late (open) ones lead.
    map.forEach(list => list.sort((a, b) => Number(a.is_completed) - Number(b.is_completed)));
    return map;
  }, [tasks]);

  // Projects on screen, for the colour key.
  const legend = useMemo(() => {
    const seen = new Map<string, { name: string; color: string }>();
    tasks.forEach(task => {
      if (task.project_id && !seen.has(task.project_id)) {
        seen.set(task.project_id, {
          name: decodeHtmlEntities(task.project_name || ''),
          color: task.project_color || 'var(--home-accent)',
        });
      }
    });
    return [...seen.values()].slice(0, 5);
  }, [tasks]);

  // The month's numbers, for the line under the title.
  const summary = useMemo(() => {
    const inView = (key: string) =>
      calView === 'year' ? dayjs(key).isSame(cursor, 'year') : calView === 'week' ? true : dayjs(key).isSame(cursor, 'month');
    let due = 0;
    let late = 0;
    tasksByDay.forEach((list, key) => {
      if (!inView(key)) return;
      list.forEach(task => {
        if (task.is_completed) return;
        due += 1;
        if (dayjs(key).isBefore(today, 'day')) late += 1;
      });
    });
    let off = 0;
    timeOffByDate.forEach((_, key) => {
      if (inView(key)) off += 1;
    });
    return { due, late, off };
  }, [tasksByDay, timeOffByDate, calView, cursor, today]);

  const openTask = useCallback(
    (task: IHomeCalendarTask) => {
      dispatch(setSelectedTaskId(task.id));
      dispatch(fetchTask({ taskId: task.id, projectId: task.project_id }));
      dispatch(setProjectId(task.project_id));
      dispatch(setShowTaskDrawer(true));
    },
    [dispatch]
  );

  const selectDay = (day: Dayjs) => {
    setSelectedDay(day);
    dispatch(setHomeTasksConfig({ ...homeTasksConfig, selected_date: day }));
  };

  const go = (step: -1 | 1) => setCursor(current => current.add(step, calView));
  const goToday = () => {
    setCursor(dayjs());
    selectDay(dayjs());
  };

  const setGroup = (group: HomeAssignedGroup) =>
    dispatch(setHomeTasksConfig({ ...homeTasksConfig, tasks_group_by: group }));
  const group = isHomeAssignedGroup(homeTasksConfig.tasks_group_by) ? homeTasksConfig.tasks_group_by : 0;

  /** Drop a task on a day: new deadline at once here, saved over the socket, reloaded shortly after. */
  const moveTask = (taskId: string, day: string) => {
    const task = (tasksData?.body || []).find(item => item.id === taskId);
    if (!task) return;
    const current = dayjs(moved[taskId] || task.end_date).format(KEY);
    if (current === day) return;
    setMoved(previous => ({ ...previous, [taskId]: day }));
    setDeadline({ id: task.id } as IProjectTask, day);
    message.success(
      t('homeCalendar.moved', {
        defaultValue: 'Moved to {{day}}',
        day: new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(
          dayjs(day).toDate()
        ),
      }),
      1.6
    );
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(
      () => dispatch(homePageApi.util.invalidateTags(['calendarTasks', 'myTasks'])),
      SETTLE_MS
    );
  };

  const dropProps = (key: string) => ({
    onDragOver: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes('application/x-worklenz-task')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (dragOverDay !== key) setDragOverDay(key);
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOverDay(null);
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      setDragOverDay(null);
      const taskId = event.dataTransfer.getData('application/x-worklenz-task');
      if (taskId) moveTask(taskId, key);
    },
  });

  const dragProps = (task: IHomeCalendarTask) => ({
    draggable: true,
    onDragStart: (event: React.DragEvent) => {
      event.dataTransfer.setData('application/x-worklenz-task', task.id);
      event.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => setDragOverDay(null),
  });

  const formatDay = (day: Dayjs, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, options).format(day.toDate());

  const title =
    calView === 'year'
      ? String(cursor.year())
      : calView === 'week'
        ? `${formatDay(cursor.startOf('isoWeek'), { month: 'short', day: 'numeric' })} – ${formatDay(cursor.endOf('isoWeek'), { month: 'short', day: 'numeric', year: 'numeric' })}`
        : formatDay(cursor, { month: 'long', year: 'numeric' });

  const weekdays = useMemo(
    () => Array.from({ length: 7 }, (_, index) => formatDay(dayjs().startOf('isoWeek').add(index, 'day'), { weekday: 'short' })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale]
  );

  const renderChip = (task: IHomeCalendarTask, dayKey: string) => {
    const ring = ringOf(task);
    const isLate = ring !== 'done' && dayjs(dayKey).isBefore(today, 'day');
    return (
      <button
        key={task.id}
        type="button"
        className={`hcal-chip is-${ring}${isLate ? ' is-late' : ''}`}
        style={{ '--p': task.project_color || 'var(--home-accent)' } as React.CSSProperties}
        onClick={event => {
          event.stopPropagation();
          openTask(task);
        }}
        title={decodeHtmlEntities(task.name)}
        {...dragProps(task)}
      >
        <StatusRing state={ring} size={12} />
        <span {...lineDirection(task.name)}>{decodeHtmlEntities(task.name)}</span>
      </button>
    );
  };

  /* ---- Month ---- */
  const renderMonth = () => {
    const days: Dayjs[] = [];
    for (let day = rangeStart; !day.isAfter(rangeEnd, 'day'); day = day.add(1, 'day')) days.push(day);
    return (
      <div className="hcal-month">
        <div className="hcal-grid">
          <div className="hcal-dow">
            {weekdays.map(label => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <div className="hcal-cells" style={{ gridTemplateRows: `repeat(${days.length / 7}, minmax(112px, 1fr))` }}>
            {days.map(day => {
              const key = day.format(KEY);
              const list = tasksByDay.get(key) || [];
              const off = timeOffByDate.get(key) || [];
              const offStart = off.find(entry => dayjs(entry.start_date).isSame(day, 'day') || day.isoWeekday() === 1);
              const className = [
                'hcal-cell',
                !day.isSame(cursor, 'month') && 'is-other',
                day.isoWeekday() >= 6 && 'is-weekend',
                day.isSame(today, 'day') && 'is-today',
                day.isSame(selectedDay, 'day') && 'is-selected',
                dragOverDay === key && 'is-drop',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <div
                  key={key}
                  className={className}
                  role="button"
                  tabIndex={0}
                  aria-label={formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}
                  onClick={() => selectDay(day)}
                  onKeyDown={event => (event.key === 'Enter' || event.key === ' ') && selectDay(day)}
                  {...dropProps(key)}
                >
                  <span className="hcal-num">{day.date()}</span>
                  {off.length > 0 && (
                    <div
                      className={`hcal-off${dayjs(off[0].start_date).isSame(day, 'day') ? ' is-start' : ''}${dayjs(off[0].end_date).isSame(day, 'day') ? ' is-end' : ''}`}
                      onClick={event => {
                        event.stopPropagation();
                        onTimeOffClick?.(off[0]);
                      }}
                    >
                      {offStart ? (
                        <>
                          <b>{offStart.member_name?.split(' ')[0]}</b> · {timeOffLabel(offStart, t)}
                        </>
                      ) : (
                        ' '
                      )}
                    </div>
                  )}
                  {(meetingsByDay.get(key) || []).slice(0, 2).map(item => renderMeeting(item))}
                  {list.slice(0, DAY_LIMIT).map(task => renderChip(task, key))}
                  {list.length > DAY_LIMIT && (
                    <span className="hcal-more">
                      {t('homeCalendar.more', { defaultValue: '+{{count}} more', count: list.length - DAY_LIMIT })}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {renderDayPanel()}
      </div>
    );
  };

  /* ---- The chosen day, beside the month ---- */
  const renderDayPanel = () => {
    const key = selectedDay.format(KEY);
    const list = tasksByDay.get(key) || [];
    const upcomingOff = timeOffEntries
      .filter(entry => !dayjs(entry.end_date).isBefore(today, 'day'))
      .sort((a, b) => (a.start_date < b.start_date ? -1 : 1))[0];
    const open = list.filter(task => !task.is_completed).length;
    return (
      <aside className="hcal-day home-panel">
        <h3>{formatDay(selectedDay, { weekday: 'long', month: 'short', day: 'numeric' })}</h3>
        <p className="hcal-day__sub">
          {selectedDay.isSame(today, 'day') && `${t('tasks.today', { defaultValue: 'Today' })} · `}
          {list.length
            ? t('homeCalendar.tasksDue', { defaultValue: '{{count}} tasks due', count: list.length })
            : t('homeCalendar.nothingDue', { defaultValue: 'Nothing due' })}
          {open > 0 && open < list.length && ` · ${t('homeCalendar.open', { defaultValue: '{{count}} open', count: open })}`}
        </p>
        <div className="hcal-day__list">
          {list.map(task => {
            const ring = ringOf(task);
            const isLate = ring !== 'done' && selectedDay.isBefore(today, 'day');
            const person = task.assignees?.[0];
            return (
              <button
                type="button"
                key={task.id}
                className={`hcal-day__row is-${ring}${isLate ? ' is-late' : ''}`}
                onClick={() => openTask(task)}
                {...dragProps(task)}
              >
                <StatusRing state={ring} size={16} />
                <span className="hcal-day__text">
                  <b {...lineDirection(task.name)}>{decodeHtmlEntities(task.name)}</b>
                  <span>
                    <i style={{ background: task.project_color || 'var(--home-accent)' }} />
                    {decodeHtmlEntities(task.project_name || '')}
                  </span>
                </span>
                {task.priority_name && (
                  <span className="hcal-day__prio" style={{ color: task.priority_color || undefined }}>
                    {task.priority_name}
                  </span>
                )}
                {person && (
                  <Tooltip title={task.assignees.map(a => a.name).join(', ')}>
                    {person.avatar_url ? (
                      <img className="hcal-av" src={person.avatar_url} alt="" />
                    ) : (
                      <span className="hcal-av">{person.name?.charAt(0).toUpperCase()}</span>
                    )}
                  </Tooltip>
                )}
              </button>
            );
          })}
        </div>
        <button type="button" className="hcal-day__add" onClick={() => setModalDate(selectedDay)}>
          <Plus size={15} aria-hidden />
          {t('homeCalendar.addForDay', { defaultValue: 'Add a task for this day' })}
        </button>
        {upcomingOff && (
          <button type="button" className="hcal-day__off" onClick={() => onTimeOffClick?.(upcomingOff)}>
            <b>{t('homeCalendar.comingUpOff', { defaultValue: 'Coming up off:' })}</b>{' '}
            {upcomingOff.member_name} · {formatDay(dayjs(upcomingOff.start_date), { month: 'short', day: 'numeric' })}
            {upcomingOff.end_date !== upcomingOff.start_date &&
              ` – ${formatDay(dayjs(upcomingOff.end_date), { month: 'short', day: 'numeric' })}`}
            , {timeOffLabel(upcomingOff, t).toLowerCase()}
          </button>
        )}
      </aside>
    );
  };

  /* ---- Week ---- */
  const renderWeek = () => {
    const days = Array.from({ length: 7 }, (_, index) => rangeStart.add(index, 'day'));
    return (
      <div className="hcal-week home-panel">
        {days.map(day => {
          const key = day.format(KEY);
          const list = tasksByDay.get(key) || [];
          const off = timeOffByDate.get(key) || [];
          const className = [
            'hcal-wcol',
            day.isoWeekday() >= 6 && 'is-weekend',
            day.isSame(today, 'day') && 'is-today',
            dragOverDay === key && 'is-drop',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div key={key} className={className} {...dropProps(key)}>
              <div className="hcal-wcol__head">
                <span>{formatDay(day, { weekday: 'short' })}</span>
                <b>{day.date()}</b>
              </div>
              {off.map(entry => (
                <button key={entry.id} type="button" className="hcal-off is-start is-end" onClick={() => onTimeOffClick?.(entry)}>
                  <b>{entry.member_name?.split(' ')[0]}</b> · {timeOffLabel(entry, t)}
                </button>
              ))}
              {(meetingsByDay.get(key) || []).map(item => renderMeeting(item, true))}
              {list.map(task => {
                const ring = ringOf(task);
                const isLate = ring !== 'done' && day.isBefore(today, 'day');
                const person = task.assignees?.[0];
                return (
                  <button
                    type="button"
                    key={task.id}
                    className={`hcal-card is-${ring}${isLate ? ' is-late' : ''}`}
                    style={{ '--p': task.project_color || 'var(--home-accent)' } as React.CSSProperties}
                    onClick={() => openTask(task)}
                    {...dragProps(task)}
                  >
                    <span className="hcal-card__top">
                      <StatusRing state={ring} size={14} />
                      <b {...lineDirection(task.name)}>{decodeHtmlEntities(task.name)}</b>
                    </span>
                    <span className="hcal-card__meta">
                      <i />
                      <span>{decodeHtmlEntities(task.project_name || '')}</span>
                      {person &&
                        (person.avatar_url ? (
                          <img className="hcal-av is-small" src={person.avatar_url} alt="" />
                        ) : (
                          <span className="hcal-av is-small">{person.name?.charAt(0).toUpperCase()}</span>
                        ))}
                    </span>
                  </button>
                );
              })}
              <button type="button" className="hcal-wcol__add" onClick={() => setModalDate(day)}>
                <Plus size={14} aria-hidden />
                {t('homeCalendar.add', { defaultValue: 'Add' })}
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  /* ---- Year: twelve small months, the busier a day the stronger its dot ---- */
  const renderYear = () => {
    const months = Array.from({ length: 12 }, (_, index) => cursor.startOf('year').month(index));
    const narrow = Array.from({ length: 7 }, (_, index) =>
      formatDay(dayjs().startOf('isoWeek').add(index, 'day'), { weekday: 'narrow' })
    );
    return (
      <div className="hcal-year">
        {months.map(monthStart => {
          const start = monthStart.startOf('isoWeek');
          const end = monthStart.endOf('month').endOf('isoWeek');
          const days: Dayjs[] = [];
          for (let day = start; !day.isAfter(end, 'day'); day = day.add(1, 'day')) days.push(day);
          const monthCount = days
            .filter(day => day.isSame(monthStart, 'month'))
            .reduce((sum, day) => sum + (tasksByDay.get(day.format(KEY))?.length || 0), 0);
          return (
            <button
              type="button"
              key={monthStart.format('YYYY-MM')}
              className={`hcal-mini home-panel${monthStart.isSame(today, 'month') ? ' is-current' : ''}`}
              onClick={() => {
                setCursor(monthStart);
                setCalView('month');
              }}
            >
              <span className="hcal-mini__title">
                {formatDay(monthStart, { month: 'long' })}
                {monthCount > 0 && <em>{monthCount}</em>}
              </span>
              <span className="hcal-mini__grid">
                {narrow.map((label, index) => (
                  <i key={`h${index}`} className="is-head">
                    {label}
                  </i>
                ))}
                {days.map(day => {
                  const count = tasksByDay.get(day.format(KEY))?.length || 0;
                  const className = [
                    !day.isSame(monthStart, 'month') && 'is-other',
                    day.isSame(today, 'day') && 'is-today',
                    count > 0 && `has-${Math.min(count, 3)}`,
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <i key={day.format(KEY)} className={className}>
                      {day.date()}
                    </i>
                  );
                })}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="hcal">
      <header className="hcal-head">
        <div>
          <h1 className="home-header__hello">{t('homeCalendar.title', { defaultValue: 'Calendar' })}</h1>
          <p className="hcal-sub">
            {title}
            {summary.late > 0 && (
              <>
                {' · '}
                <b>{t('myTasksView.summaryLate', { defaultValue: '{{count}} late', count: summary.late })}</b>
              </>
            )}
            {' · '}
            {t('homeCalendar.due', { defaultValue: '{{count}} due', count: summary.due })}
            {summary.off > 0 && ` · ${t('homeCalendar.daysOff', { defaultValue: '{{count}} days off', count: summary.off })}`}
          </p>
        </div>
        <div className="hcal-nav">
          <button type="button" className="hcal-btn is-today" onClick={goToday}>
            {t('tasks.today', { defaultValue: 'Today' })}
          </button>
          <button
            type="button"
            className="hcal-btn is-icon"
            aria-label={t('homeCalendar.previous', { defaultValue: 'Previous' })}
            onClick={() => go(-1)}
          >
            <ChevronLeft size={17} aria-hidden />
          </button>
          <span className="hcal-title">{title}</span>
          <button
            type="button"
            className="hcal-btn is-icon"
            aria-label={t('homeCalendar.next', { defaultValue: 'Next' })}
            onClick={() => go(1)}
          >
            <ChevronRight size={17} aria-hidden />
          </button>
          <div className="hcal-seg" role="group">
            {(['week', 'month', 'year'] as CalendarViewType[]).map(view => (
              <button key={view} type="button" aria-pressed={calView === view} onClick={() => setCalView(view)}>
                {view === 'week'
                  ? t('homeCalendar.weekView', { defaultValue: 'Week' })
                  : view === 'month'
                    ? t('homeCalendar.monthView', { defaultValue: 'Month' })
                    : t('homeCalendar.yearView', { defaultValue: 'Year' })}
              </button>
            ))}
          </div>
          {onAddTimeOff && (
            <button
              type="button"
              className="hcal-btn is-timeoff"
              onClick={onAddTimeOff}
              aria-label={t('homeCalendar.timeOff', { defaultValue: 'Time off' })}
            >
              <Palmtree size={16} aria-hidden />
              <span className="hcal-btn__label">{t('homeCalendar.timeOff', { defaultValue: 'Time off' })}</span>
            </button>
          )}
          <button
            type="button"
            className="hcal-btn is-primary"
            onClick={() => setModalDate(selectedDay)}
            aria-label={t('homeCalendar.addTask', { defaultValue: 'Add task' })}
          >
            <Plus size={16} strokeWidth={2.4} aria-hidden />
            <span className="hcal-btn__label">{t('homeCalendar.addTask', { defaultValue: 'Add task' })}</span>
          </button>
        </div>
      </header>

      <div className="hcal-bar">
        <div className="my-tasks__views" role="group">
          <button type="button" aria-pressed={group === 0} onClick={() => setGroup(0)}>
            {t('tasks.assignedToMe', { defaultValue: 'Assigned to me' })}
          </button>
          <button type="button" aria-pressed={group === 1} onClick={() => setGroup(1)}>
            {t('tasks.assignedByMe', { defaultValue: 'Assigned by me' })}
          </button>
          <button type="button" aria-pressed={group === 3} onClick={() => setGroup(3)}>
            {t('myTasksView.sideReporter', { defaultValue: "I'm a reporter" })}
          </button>
        </div>
        <div className="hcal-filters">
          <MultiSelectFilterDropdown
            label={t('homeCalendar.statusesPlaceholder', { defaultValue: 'Status' })}
            options={statusOptions}
            selected={filterStatuses}
            onChange={setFilterStatuses}
          />
          <MultiSelectFilterDropdown
            label={t('homeCalendar.projectsPlaceholder', { defaultValue: 'Projects' })}
            searchPlaceholder={t('homeCalendar.projectsSearchPlaceholder', { defaultValue: 'Search projects' })}
            options={projectOptions}
            selected={filterProjects}
            onChange={setFilterProjects}
            loading={projectsLoading}
          />
          <MultiSelectFilterDropdown
            label={t('homeCalendar.clientsPlaceholder', { defaultValue: 'Clients' })}
            searchPlaceholder={t('homeCalendar.clientsSearchPlaceholder', { defaultValue: 'Search clients' })}
            options={clientOptions}
            selected={filterClients}
            onChange={setFilterClients}
            loading={clientsLoading}
          />
          {hasFilters && (
            <button
              type="button"
              className="my-tasks__clear"
              onClick={() => {
                setFilterStatuses([]);
                setFilterClients([]);
                setFilterProjects([]);
              }}
            >
              {t('myTasksView.clearAll', { defaultValue: 'Clear all' })}
            </button>
          )}
        </div>
        {legend.length > 0 && calView !== 'year' && (
          <div className="hcal-legend" aria-hidden>
            {legend.map(item => (
              <span key={item.name}>
                <i style={{ background: item.color }} />
                {item.name}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className={`hcal-body${isFetching && !tasksData ? ' is-loading' : ''}`}>
        {calView === 'month' && renderMonth()}
        {calView === 'week' && renderWeek()}
        {calView === 'year' && renderYear()}
      </div>

      <HomeAddTaskModal
        open={modalDate !== undefined}
        defaultDate={modalDate ?? null}
        onClose={() => setModalDate(undefined)}
        onTaskCreated={() => dispatch(homePageApi.util.invalidateTags(['calendarTasks']))}
      />
    </div>
  );
};

/** "Annual leave", "Sick", …, from the kind of time off. */
const timeOffLabel = (entry: TimeOffEntry, t: (key: string, options: { defaultValue: string }) => string) => {
  switch (entry.type) {
    case 'vacation':
      return t('homeCalendar.offVacation', { defaultValue: 'Vacation' });
    case 'sick':
      return t('homeCalendar.offSick', { defaultValue: 'Sick leave' });
    case 'personal':
      return t('homeCalendar.offPersonal', { defaultValue: 'Personal' });
    default:
      return entry.reason || t('homeCalendar.offOther', { defaultValue: 'Time off' });
  }
};

export default HomeCalendar;
