import React, { useState, useCallback } from 'react';
import {
  Flex,
  DatePicker,
  Typography,
  Button,
  Form,
  FormInstance,
  TimePicker,
} from '@/shared/antd-imports';
import { TFunction } from 'i18next';
import dayjs, { Dayjs } from 'dayjs';

import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import { colors } from '@/styles/colors';
import logger from '@/utils/errorLogger';

import { getUserSession } from '@/utils/session-helper';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  setStartDate,
  setTaskEndDate,
  setTaskDueTime,
} from '@/features/task-drawer/task-drawer.slice';
import {
  updateEnhancedKanbanTaskStartDate,
  updateEnhancedKanbanTaskEndDate,
} from '@/features/enhanced-kanban/enhanced-kanban.slice';
import useTabSearchParam from '@/hooks/useTabSearchParam';
import { updateTask } from '@/features/task-management/task-management.slice';
import { store } from '@/app/store';
import { useTaskDrawerStatuses } from '@/hooks/useTaskDrawerStatuses';
import { useDeadlineColors } from '@/components/task-deadline/deadline-colors';
import { usePastTaskDateGuard } from '@/components/task-deadline/usePastTaskDateGuard';
import { getDeadlineState, withPastDatesDisabled } from '@/utils/task-date-rules';
interface TaskDrawerDueDateProps {
  task: ITaskViewModel;
  t: TFunction;
  form: FormInstance;
  disabled?: boolean;
}

const TaskDrawerDueDate = ({ task, t, form, disabled = false }: TaskDrawerDueDateProps) => {
  const { socket } = useSocket();
  const [isShowStartDate, setIsShowStartDate] = useState(false);
  const dispatch = useAppDispatch();
  const { tab } = useTabSearchParam();
  // Date handling
  const startDayjs = task?.start_date ? dayjs(task.start_date, 'YYYY-MM-DD') : null;
  const dueDayjs = task?.end_date ? dayjs(task.end_date, 'YYYY-MM-DD') : null;
  const isValidStartDate = startDayjs?.isValid();
  const isValidDueDate = dueDayjs?.isValid();

  // Date validation
  const disabledStartDate = (current: Dayjs) => {
    if (isValidDueDate && current && dueDayjs && current > dueDayjs) {
      return true;
    }
    return false;
  };

  // Deadline cannot be before the start date; past days are disabled for both pickers below.
  const disabledEndDate = (current: Dayjs) => {
    if (isValidStartDate && current && startDayjs) {
      return current.startOf('day').isBefore(startDayjs.startOf('day'));
    }
    return false;
  };

  // The Deadline has its own colours: accent normally, orange today, red when overdue, muted when done.
  const statuses = useTaskDrawerStatuses();
  const deadlineColors = useDeadlineColors();
  const currentStatus = statuses.find(status => status.id === task?.status_id);
  const isDone = !!currentStatus?.is_done || currentStatus?.category_name?.toLowerCase() === 'done';
  const deadlineState = getDeadlineState(isValidDueDate ? dueDayjs : null, isDone);
  const deadlineTone = deadlineColors.tones[deadlineState];

  const { rejectPastDate } = usePastTaskDateGuard();

  const handleStartDateChange = (date: Dayjs | null) => {
    if (disabled) return;
    if (rejectPastDate(date, isValidStartDate ? startDayjs : null)) return;
    try {
      socket?.emit(
        SocketEvents.TASK_START_DATE_CHANGE.toString(),
        JSON.stringify({
          task_id: task.id,
          start_date: date ? date.format('YYYY-MM-DD') : null,
          parent_task: task.parent_task_id,
          time_zone: getUserSession()?.timezone_name
            ? getUserSession()?.timezone_name
            : Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      );
      socket?.once(SocketEvents.TASK_START_DATE_CHANGE.toString(), (data: IProjectTask) => {
        dispatch(setStartDate(data));

        // Also update enhanced kanban if on board tab
        if (tab === 'board') {
          dispatch(updateEnhancedKanbanTaskStartDate({ task: data }));
        }
      });
    } catch (error) {
      logger.error('Failed to update start date:', error);
    }
  };

  const handleEndDateChange = (date: Dayjs | null) => {
    if (disabled) return;
    if (rejectPastDate(date, isValidDueDate ? dueDayjs : null)) return;
    try {
      socket?.emit(
        SocketEvents.TASK_END_DATE_CHANGE.toString(),
        JSON.stringify({
          task_id: task.id,
          end_date: date ? date.format('YYYY-MM-DD') : null,
          parent_task: task.parent_task_id,
          time_zone: getUserSession()?.timezone_name
            ? getUserSession()?.timezone_name
            : Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      );
      socket?.once(SocketEvents.TASK_END_DATE_CHANGE.toString(), (data: IProjectTask) => {
        dispatch(setTaskEndDate(data));

        // Also update enhanced kanban if on board tab
        if (tab === 'board') {
          dispatch(updateEnhancedKanbanTaskEndDate({ task: data }));
        }
      });
    } catch (error) {
      logger.error('Failed to update deadline:', error);
    }
  };

  // Due time handling
  const timeValue = task?.due_time ? dayjs(task.due_time, 'HH:mm') : null;

const handleDueTimeChange = useCallback(
  (_time: dayjs.Dayjs | null, timeString: string | string[]) => {
    if (disabled) return;
    try {
      const value = Array.isArray(timeString) ? timeString[0] : timeString;
      const dueTime = value || null;

      // Optimistically update Redux immediately
      dispatch(setTaskDueTime({ id: task.id, due_time: dueTime }));
      const currentTask = store.getState().taskManagement.entities[task.id];
      if (currentTask) {
        dispatch(updateTask({ ...currentTask, due_time: dueTime }));
      }

      socket?.emit(
        SocketEvents.TASK_DUE_TIME_CHANGE.toString(),
        JSON.stringify({ task_id: task.id, due_time: dueTime })
      );

      socket?.once(
        SocketEvents.TASK_DUE_TIME_CHANGE.toString(),
        (data: { id: string; due_time: string | null }) => {
          if (!data) return;
          dispatch(setTaskDueTime({ id: data.id, due_time: data.due_time }));
          const confirmedTask = store.getState().taskManagement.entities[data.id];
          if (confirmedTask) {
            dispatch(updateTask({ ...confirmedTask, due_time: data.due_time }));
          }
        }
      );
    } catch (error) {
      logger.error('Failed to update due time:', error);
    }
  },
  [socket, dispatch, task.id, disabled]
);

  return (
    <>
      <Form.Item
        name="dueDate"
        label={
          <span style={{ color: deadlineColors.accent, fontWeight: 500 }}>
            {t('taskInfoTab.details.due-date', { defaultValue: 'Deadline' })}
          </span>
        }
      >
        <Flex align="center" gap={8}>
          {isShowStartDate && (
            <>
              <DatePicker
                placeholder={t('taskInfoTab.details.start-date', { defaultValue: 'Start Date' })}
                disabledDate={withPastDatesDisabled(disabledStartDate)}
                onChange={handleStartDateChange}
                value={isValidStartDate ? startDayjs : null}
                format={'MMM DD, YYYY'}
                suffixIcon={null}
                disabled={disabled}
              />
              <Typography.Text>-</Typography.Text>
            </>
          )}
          <DatePicker
            className="worklenz-deadline-picker"
            data-deadline-state={deadlineState}
            style={
              {
                '--deadline-color': deadlineTone.color,
                '--deadline-weight': deadlineTone.fontWeight,
                backgroundColor:
                  deadlineTone.background === 'transparent' ? undefined : deadlineTone.background,
              } as React.CSSProperties
            }
            placeholder={t('taskInfoTab.details.due-date', { defaultValue: 'Deadline' })}
            disabledDate={withPastDatesDisabled(disabledEndDate)}
            onChange={handleEndDateChange}
            value={isValidDueDate ? dueDayjs : null}
            format={'MMM DD, YYYY'}
            disabled={disabled}
          />

          <Button
            type="text"
            onClick={() => setIsShowStartDate(prev => !prev)}
            style={{ color: isShowStartDate ? 'red' : colors.skyBlue }}
            disabled={disabled}
          >
            {isShowStartDate
              ? t('taskInfoTab.details.hide-start-date', { defaultValue: 'Hide Start Date' })
              : t('taskInfoTab.details.show-start-date', { defaultValue: 'Show Start Date' })}
          </Button>
        </Flex>
      </Form.Item>
      <Form.Item
        name="dueTime"
        label={t('taskInfoTab.details.due-time', { defaultValue: 'Due Time' })}
         getValueProps={() => ({ value: timeValue })}
      >
        <TimePicker
          format="HH:mm"
          onChange={handleDueTimeChange}
          changeOnScroll
          needConfirm={false}
          placeholder={t('taskInfoTab.details.set-due-time', { defaultValue: 'Set due time' })}
          style={{ width: '160px' }}
          allowClear
          disabled={disabled}
        />
      </Form.Item>
      {task?.start_time && (
        // Set automatically the first time the task moves to a doing status; read-only.
        <Form.Item label={t('taskInfoTab.details.start-time', { defaultValue: 'Start Time' })}>
          <Typography.Text>{task.start_time}</Typography.Text>
        </Form.Item>
      )}
    </>
  );
};

export default TaskDrawerDueDate;
