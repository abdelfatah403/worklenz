import React from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import HomeTasksStatusDropdown from '@/components/home-tasks/statusDropdown/HomeTasksStatusDropdown';
import HomeTasksDatePicker from '@/components/home-tasks/taskDatePicker/home-tasks-date-picker';
import { Tooltip } from '@/shared/antd-imports';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { formatShortDate, formatWeekdayDate } from '../home-widgets/homeDates';
import { HomeTimerButton } from '../home-widgets/HomeTimerButton';
import { StatusRing } from '../home-widgets/StatusRing';
import { HomeTaskPeople } from './HomeTaskPeople';

interface HomeTaskRowProps {
  task: IMyTask;
  isDarkMode: boolean;
  onOpen: (task: IMyTask) => void;
  /** Left out where tasks can't be pinned. */
  onTogglePin?: (task: IMyTask) => void;
  /** Shows who the task is assigned to, or, with `assign`, a button to choose someone. */
  people?: 'show' | 'assign';
}

/** The controls inside a row do their own thing; only the rest of the row opens the task. */
const stopPropagation = (event: React.SyntheticEvent) => event.stopPropagation();

/**
 * One task on the Priorities list or the My Tasks page. Where there is room its status, priority and deadline have
 * columns of their own; on a phone it is two lines, with the project and deadline under the name.
 */
export const HomeTaskRow: React.FC<HomeTaskRowProps> = React.memo(({ task, isDarkMode, onOpen, onTogglePin, people }) => {
  const { t } = useTranslation('home');
  const navigate = useNavigate();

  const projectName = decodeHtmlEntities(task.project_name);
  const isPinned = task.is_pinned === true;
  const pinLabel = isPinned
    ? t('tasks.unpinTask', { defaultValue: 'Unpin task' })
    : t('tasks.pinTask', { defaultValue: 'Pin task' });
  const ringState = task.status_category?.is_done ? 'done' : task.status_category?.is_doing ? 'doing' : 'todo';
  const priorityColor = (isDarkMode ? task.priority_color_dark : undefined) ?? task.priority_color;

  // Where the rows have room for people, deadlines have room to be written out too.
  const formatDeadline = (date: Dayjs): string => {
    const days = date.startOf('day').diff(dayjs().startOf('day'), 'day');
    if (days < 0) return t('waiting.daysLate', { defaultValue: '{{count}} days late', count: -days });
    if (days === 0) return t('tasks.today', { defaultValue: 'Today' });
    if (days === 1) return t('tasks.tomorrow', { defaultValue: 'Tomorrow' });
    return formatWeekdayDate(date);
  };

  const openProject = () =>
    task.project_id && navigate(`/worklenz/projects/${task.project_id}?tab=tasks-list&pinned_tab=tasks-list`);

  return (
    <div className="home-task" role="listitem" onClick={() => onOpen(task)}>
      <StatusRing state={ringState} />

      <div className="home-task__main">
        {/* Its click reaches the row, which opens the task. */}
        <button type="button" className="home-task__name">
          {decodeHtmlEntities(task.name)}
        </button>
        <span className="home-task__sub">
          {people
            ? projectName
            : [projectName, task.end_date && formatShortDate(dayjs(task.end_date, 'YYYY-MM-DD'))].filter(Boolean).join(' · ')}
        </span>
      </div>

      <div className="home-task__actions" onClick={stopPropagation}>
        {onTogglePin && (
          <Tooltip title={pinLabel}>
            <button
              type="button"
              className={`home-task__pin${isPinned ? ' is-pinned' : ''}`}
              aria-pressed={isPinned}
              aria-label={pinLabel}
              onClick={() => onTogglePin(task)}
            >
              <Pin size={15} fill={isPinned ? 'currentColor' : 'none'} aria-hidden />
            </button>
          </Tooltip>
        )}
        <HomeTimerButton taskId={task.id || ''} variant="row" />
      </div>

      <div className="home-task__project" onClick={stopPropagation}>
        <button type="button" title={projectName} onClick={openProject}>
          <i aria-hidden className="home-tile" style={{ '--project': task.project_color || 'var(--home-accent)' } as React.CSSProperties}>
            {projectName.trim().charAt(0).toUpperCase()}
          </i>
          <span>{projectName}</span>
        </button>
      </div>

      {people && (
        <div className="home-task__people" onClick={stopPropagation}>
          <HomeTaskPeople task={task} isDarkMode={isDarkMode} canAssign={people === 'assign'} />
        </div>
      )}

      <div className="home-task__status" onClick={stopPropagation}>
        <HomeTasksStatusDropdown task={task} teamId={task.team_id || ''} variant="text" />
      </div>

      <div className="home-task__priority" style={{ '--priority': priorityColor } as React.CSSProperties}>
        {task.priority_name && (
          <>
            <PriorityBars level={task.priority_value ?? 0} />
            <span>{task.priority_name}</span>
          </>
        )}
      </div>

      <div className="home-task__deadline" onClick={stopPropagation}>
        <HomeTasksDatePicker record={task} isQuiet formatDate={people ? formatDeadline : undefined} />
      </div>
    </div>
  );
});

HomeTaskRow.displayName = 'HomeTaskRow';

const BARS = [
  { x: 0, y: 8, height: 6 },
  { x: 5.5, y: 4.5, height: 9.5 },
  { x: 11, y: 1, height: 13 },
];

/** Signal bars: one for low (0), two for medium (1), all three from high (2) up. */
const PriorityBars: React.FC<{ level: number }> = ({ level }) => (
  <svg width="15" height="14" viewBox="0 0 15 14" aria-hidden focusable="false">
    {BARS.map(({ x, y, height }, index) => (
      <rect
        key={x}
        x={x}
        y={y}
        width="3.6"
        height={height}
        rx="1.2"
        fill="currentColor"
        opacity={index <= level ? 1 : 0.25}
      />
    ))}
  </svg>
);
