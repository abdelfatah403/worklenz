import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarCheck,
  CalendarDays,
  Clock,
  Flag,
  MessageCircle,
  Tag,
  User,
} from 'lucide-react';
import { Drawer } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';
import useTaskStatusChange from '@/hooks/useTaskStatusChange';
import { selectTaskById } from '@/features/task-management/task-management.slice';
import { Task } from '@/types/task-management.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import TaskPriorityDropdown from '@/components/task-management/task-priority-dropdown';
import { AssigneesColumn, EstimationColumn } from '../components/TaskRowColumns';
import { DatePickerColumn } from '../components/DatePickerColumn';
import { LabelsColumnWithOverflow } from '../components/LabelsColumnWithOverflow';
import { useTaskRowState } from '../hooks/useTaskRowState';
import StatusCircle from './StatusCircle';

interface PhoneTaskSheetProps {
  taskId: string | null;
  /** A board task, which the task list's store doesn't have. */
  boardTask?: Task;
  /** Only the statuses (tapping a status circle), or the task's main fields too. */
  statusOnly: boolean;
  open: boolean;
  groupName: string;
  projectId: string;
  isDarkMode: boolean;
  readOnly: boolean;
  canCreateTask: boolean;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  onComment: (taskId: string) => void;
}

/** Phones: a task's status and main fields in a sheet from the bottom of the screen. */
const PhoneTaskSheet: React.FC<PhoneTaskSheetProps> = ({
  taskId,
  boardTask,
  open,
  onClose,
  ...rest
}) => {
  const listTask = useAppSelector(state =>
    taskId && !boardTask ? selectTaskById(state, taskId) : undefined
  );
  const task = boardTask ?? listTask;

  return (
    <Drawer
      open={open && !!task}
      placement="bottom"
      height="auto"
      closable={false}
      onClose={onClose}
      rootClassName="pt-sheet"
      styles={{ body: { padding: 0 } }}
    >
      {task && (
        <SheetContent task={task} isBoard={!!boardTask} open={open} onClose={onClose} {...rest} />
      )}
    </Drawer>
  );
};

type SheetContentProps = Omit<PhoneTaskSheetProps, 'taskId' | 'boardTask'> & {
  task: Task;
  isBoard: boolean;
};

const SheetContent: React.FC<SheetContentProps> = ({
  task,
  isBoard,
  statusOnly,
  open,
  groupName,
  projectId,
  isDarkMode,
  readOnly,
  canCreateTask,
  onClose,
  onOpenTask,
  onComment,
}) => {
  const { t } = useTranslation('phone-task-list');
  const { t: tPermissions } = useTranslation('task-permissions');
  const { canEditRestrictedFields } = useTaskFieldPermissions();
  const [activeDatePicker, setActiveDatePicker] = useState<string | null>(null);
  const { convertedTask, formattedDates, dateValues, labelsAdapter } = useTaskRowState(task);
  const { statusList, currentStatus, doneGate, isCheckingDoneGate, changeStatus } =
    useTaskStatusChange(task, projectId, open && !readOnly, { optimistic: !isBoard });

  const isLocked = readOnly || !canEditRestrictedFields;
  const datesDisabled = isLocked || !canCreateTask;
  const isDoneLocked = !currentStatus?.is_done && (doneGate.blocked || isCheckingDoneGate);
  const doneNote = currentStatus?.is_done
    ? null
    : isCheckingDoneGate
      ? null
      : doneGate.blocked
        ? doneGate.reason === 'subtasks'
          ? tPermissions('doneGate.subtasksOpen', {
              defaultValue: 'Finish all subtasks first ({{open}} of {{total}} still open)',
              open: doneGate.openSubtasks,
              total: doneGate.totalSubtasks,
            })
          : tPermissions('doneGate.needsApproval', {
              defaultValue: 'Needs Team Lead or Head approval',
            })
        : null;

  const selectStatus = async (statusId: string) => {
    if (statusId === currentStatus?.id) return;
    if ((await changeStatus(statusId)) && statusOnly) onClose();
  };

  return (
    <div className="pt-sheet__inner">
      <span className="pt-sheet__grab" aria-hidden />
      <h2 className="pt-sheet__title">{decodeHtmlEntities(task.title || task.name)}</h2>
      <p className="pt-sheet__path">
        {[task.task_key, groupName].filter(Boolean).join(' · ')}
      </p>

      <div
        className={`pt-sheet__statuses${statusList.length > 3 ? ' is-many' : ''}`}
        role="radiogroup"
        aria-label={t('status', { defaultValue: 'Status' })}
      >
        {statusList.map(status => {
          const selected = status.id === currentStatus?.id;
          return (
            <button
              key={status.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className={selected ? 'is-selected' : undefined}
              disabled={readOnly || (status.is_done === true && !selected && isDoneLocked)}
              onClick={() => void selectStatus(status.id!)}
            >
              <StatusCircle status={status} size={18} />
              <span>
                {status.is_done && !selected && doneGate.approveAndComplete
                  ? tPermissions('approval.approveAndMarkDone', {
                      defaultValue: 'Approve and mark done',
                    })
                  : status.name}
              </span>
            </button>
          );
        })}
      </div>
      {doneNote && <p className="pt-sheet__note">{doneNote}</p>}

      {!statusOnly && (
        <>
          <div className="pt-sheet__fields">
            <Field icon={<User size={18} />} label={t('assignees', { defaultValue: 'Assignees' })}>
              <AssigneesColumn
                width="auto"
                task={task}
                convertedTask={convertedTask}
                isDarkMode={isDarkMode}
                canCreateTask={canCreateTask}
                isGuest={isLocked}
              />
            </Field>
            <Field icon={<CalendarDays size={18} />} label={t('startDate', { defaultValue: 'Start date' })}>
              <DatePickerColumn
                width="auto"
                task={task}
                field="startDate"
                formattedDate={formattedDates.start}
                dateValue={dateValues.start}
                isDarkMode={isDarkMode}
                activeDatePicker={activeDatePicker}
                onActiveDatePickerChange={setActiveDatePicker}
                disabled={datesDisabled}
              />
            </Field>
            <Field icon={<CalendarCheck size={18} />} label={t('deadline', { defaultValue: 'Deadline' })}>
              <DatePickerColumn
                width="auto"
                task={task}
                field="dueDate"
                formattedDate={formattedDates.due}
                dateValue={dateValues.due}
                isDarkMode={isDarkMode}
                activeDatePicker={activeDatePicker}
                onActiveDatePickerChange={setActiveDatePicker}
                disabled={datesDisabled}
              />
            </Field>
            <Field icon={<Flag size={18} />} label={t('priority', { defaultValue: 'Priority' })}>
              <TaskPriorityDropdown
                task={task}
                projectId={projectId}
                isDarkMode={isDarkMode}
                disabled={isLocked}
              />
            </Field>
            <Field icon={<Tag size={18} />} label={t('labels', { defaultValue: 'Labels' })}>
              <LabelsColumnWithOverflow
                width="200px"
                task={task}
                labelsAdapter={labelsAdapter}
                isDarkMode={isDarkMode}
                columnId="labels"
                disabled={isLocked}
              />
            </Field>
            {/* The board's tasks come without their estimate */}
            {!isBoard && (
              <Field icon={<Clock size={18} />} label={t('estimate', { defaultValue: 'Estimate' })}>
                <EstimationColumn width="auto" task={task} disabled={!canCreateTask || readOnly} />
              </Field>
            )}
          </div>
          <div className="pt-sheet__actions">
            <button type="button" onClick={() => onComment(task.id)}>
              <MessageCircle size={18} aria-hidden />
              {t('comment', { defaultValue: 'Comment' })}
            </button>
            <button type="button" className="is-primary" onClick={() => onOpenTask(task.id)}>
              {t('openTask', { defaultValue: 'Open task' })}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

const Field: React.FC<{ icon: React.ReactNode; label: string; children: React.ReactNode }> = ({
  icon,
  label,
  children,
}) => (
  <div className="pt-field">
    {icon}
    <span className="pt-field__label">{label}</span>
    <div className="pt-field__value">{children}</div>
  </div>
);

export default PhoneTaskSheet;
