import React, { useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { ArrowRight, CalendarDays, Play, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Form, Popover } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { useTaskDrawerStatuses } from '@/hooks/useTaskDrawerStatuses';
import { useTaskTimerWithConflictCheck } from '@/hooks/useTaskTimerWithConflictCheck';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';
import type { ITaskViewModel } from '@/types/tasks/task.types';
import { getDeadlineState } from '@/utils/task-date-rules';
import TaskDrawerStatusDropdown from '../task-drawer-status-dropdown/task-drawer-status-dropdown';
import TaskDrawerPrioritySelector from '../shared/info-tab/details/task-drawer-priority-selector/task-drawer-priority-selector';
import TaskDrawerDueDate from '../shared/info-tab/details/task-drawer-due-date/task-drawer-due-date';
import { useTaskViewState } from './useTaskViewState';

/** "1h 20m", or "45m"; whole minutes. */
export const formatDuration = (seconds: number): string => {
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
};

/** What gets changed most, right under the name: status, priority, dates and the timer. */
export const TaskViewQuickRow: React.FC<{ isGuest: boolean; canCreateTask: boolean }> = ({ isGuest, canCreateTask }) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const task = useAppSelector(state => state.taskDrawerReducer.taskFormViewModel?.task) as ITaskViewModel | undefined;
  const selectedTaskId = useAppSelector(state => state.taskDrawerReducer.selectedTaskId);
  const statuses = useTaskDrawerStatuses();
  const teamId = useAuthService().getCurrentSession()?.team_id ?? '';
  const isFieldLocked = !useTaskFieldPermissions().canEditRestrictedFields;
  const { ringState } = useTaskViewState();
  const { started, timeString, handleStartTimer, handleStopTimer } = useTaskTimerWithConflictCheck(
    selectedTaskId || '',
    task?.timer_start_time ? String(task.timer_start_time) : null
  );

  const startLabel = t('taskView.startTimer', { defaultValue: 'Start timer' });
  const stopLabel = t('taskView.stopTimer', { defaultValue: 'Stop timer' });
  const isReadOnly = isGuest || !canCreateTask;
  const estimateSeconds = ((task?.total_hours || 0) * 60 + (task?.total_minutes || 0)) * 60;
  const loggedSeconds = task?.logged_seconds || 0;

  return (
    <div className={`task-view__quick is-${ringState}`}>
      <TaskDrawerStatusDropdown
        statuses={statuses}
        task={task ?? ({} as ITaskViewModel)}
        teamId={teamId}
        disabled={isGuest}
      />
      {task && (
        <span className={`task-view__chip task-view__priority${isReadOnly || isFieldLocked ? ' is-locked' : ''}`}>
          <TaskDrawerPrioritySelector task={task} variant="bars" />
        </span>
      )}
      {task && <DatesChip task={task} disabled={isReadOnly || isFieldLocked} isDone={ringState === 'done'} />}
      {!isGuest && selectedTaskId && (
        <button
          type="button"
          className={`task-view__timer${started ? ' is-running' : ''}`}
          aria-label={started ? `${stopLabel}: ${timeString}` : startLabel}
          onClick={started ? handleStopTimer : handleStartTimer}
        >
          {started ? (
            <Square size={11} fill="currentColor" strokeWidth={2.6} aria-hidden />
          ) : (
            <Play size={13} strokeWidth={2.6} aria-hidden />
          )}
          {started ? timeString : startLabel}
        </button>
      )}
      {(loggedSeconds > 0 || estimateSeconds > 0) && (
        <span className="task-view__logged">
          {estimateSeconds > 0
            ? t('taskView.loggedOf', {
                defaultValue: '{{logged}} of {{estimate}}',
                logged: formatDuration(loggedSeconds),
                estimate: formatDuration(estimateSeconds),
              })
            : t('taskView.logged', { defaultValue: '{{logged}} logged', logged: formatDuration(loggedSeconds) })}
        </span>
      )}
    </div>
  );
};

/** "Today", "Tomorrow" or "Dec 18". */
const formatDay = (date: Dayjs, t: (key: string, options: { defaultValue: string }) => string) => {
  const days = date.startOf('day').diff(dayjs().startOf('day'), 'day');
  if (days === 0) return t('taskView.today', { defaultValue: 'Today' });
  if (days === 1) return t('taskView.tomorrow', { defaultValue: 'Tomorrow' });
  return new Intl.DateTimeFormat(dayjs.locale(), {
    month: 'short',
    day: 'numeric',
    year: date.year() === dayjs().year() ? undefined : 'numeric',
  }).format(date.toDate());
};

/** Start → deadline in one button; the full date fields (with the time) open from it. */
const DatesChip: React.FC<{ task: ITaskViewModel; disabled: boolean; isDone: boolean }> = ({ task, disabled, isDone }) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const [form] = Form.useForm();
  const [isOpen, setIsOpen] = useState(false);
  const start = task.start_date ? dayjs(task.start_date.slice(0, 10), 'YYYY-MM-DD') : null;
  const end = task.end_date ? dayjs(task.end_date.slice(0, 10), 'YYYY-MM-DD') : null;
  const state = getDeadlineState(end, isDone);
  const label = t('taskInfoTab.details.due-date', { defaultValue: 'Deadline' });

  return (
    <Popover
      open={isOpen}
      onOpenChange={setIsOpen}
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      overlayClassName="task-view__dates-popover"
      content={
        <Form form={form} layout="horizontal" labelCol={{ flex: '96px' }} colon={false} disabled={disabled}>
          <TaskDrawerDueDate task={task} t={t} form={form} disabled={disabled} />
        </Form>
      }
    >
      <button type="button" className="task-view__chip task-view__dates" aria-label={label}>
        <CalendarDays size={15} aria-hidden />
        {start && (
          <>
            {formatDay(start, t)}
            <ArrowRight size={13} aria-hidden className="task-view__arrow" />
          </>
        )}
        {end ? (
          <b className={`is-${state}`}>
            {formatDay(end, t)}
            {task.due_time ? ` ${task.due_time}` : ''}
          </b>
        ) : (
          <span className="task-view__placeholder">
            {t('taskView.setDeadline', { defaultValue: 'Set deadline' })}
          </span>
        )}
      </button>
    </Popover>
  );
};
