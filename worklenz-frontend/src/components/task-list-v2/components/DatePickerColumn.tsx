import React, { memo, useCallback, useState, useEffect } from 'react';
import { DatePicker, Tooltip } from '@/shared/antd-imports';
import { CloseOutlined } from '@/shared/antd-imports';
import { dayjs, taskManagementAntdConfig } from '@/shared/antd-imports';
import { Task } from '@/types/task-management.types';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { useTranslation } from 'react-i18next';
import { DeadlineDate } from '@/components/task-deadline/DeadlineDate';
import { usePastTaskDateGuard } from '@/components/task-deadline/usePastTaskDateGuard';
import { withPastDatesDisabled } from '@/utils/task-date-rules';

interface DatePickerColumnProps {
  width: string;
  task: Task;
  field: 'dueDate' | 'startDate';
  formattedDate: string | null;
  dateValue: dayjs.Dayjs | undefined;
  isDarkMode: boolean;
  activeDatePicker: string | null;
  onActiveDatePickerChange: (field: string | null) => void;
  disabled?: boolean;
}

export const DatePickerColumn: React.FC<DatePickerColumnProps> = memo(
  ({
    width,
    task,
    field,
    formattedDate,
    dateValue,
    isDarkMode,
    activeDatePicker,
    onActiveDatePickerChange,
    disabled = false,
  }) => {
    const { socket, connected } = useSocket();
    const { t } = useTranslation('task-list-table');
    const { rejectPastDate } = usePastTaskDateGuard();

    // Local state for optimistic UI — prevents snap-back on controlled DatePicker
    const [localDate, setLocalDate] = useState<dayjs.Dayjs | null>(dateValue ?? null);

    // Sync local state when parent updates dateValue (socket response arrives)
    useEffect(() => {
      setLocalDate(dateValue ?? null);
    }, [dateValue]);

    // Date validation - parse task dates
    const startDayjs = task?.startDate ? dayjs(task.startDate, 'YYYY-MM-DD') : null;
    const dueDayjs = task?.dueDate ? dayjs(task.dueDate, 'YYYY-MM-DD') : null;
    const isValidStartDate = startDayjs?.isValid();
    const isValidDueDate = dueDayjs?.isValid();

    // Date validation functions - prevent invalid date combinations.
    // Comparisons are normalized to startOf('day') so that a same-day
    // start/end selection is never rejected due to a stray time component
    // on either side of the comparison.
    const disabledStartDate = (current: dayjs.Dayjs) => {
      // Start date cannot be after due date
      if (isValidDueDate && current && dueDayjs) {
        return current.startOf('day').isAfter(dueDayjs.startOf('day'));
      }
      return false;
    };

    const disabledEndDate = (current: dayjs.Dayjs) => {
      // Deadline cannot be before start date. Past days are disabled separately
      // (withPastDatesDisabled below) for both fields.
      if (isValidStartDate && current && startDayjs) {
        return current.startOf('day').isBefore(startDayjs.startOf('day'));
      }
      return false;
    };

    // Handle date change (called by DatePicker onChange)
    const handleDateChange = useCallback(
      (date: dayjs.Dayjs | null) => {
        if (!connected || !socket) return;

        // A new date in the past is never sent (the server refuses it too). Clearing is allowed.
        if (rejectPastDate(date, dateValue)) return;

        // Optimistic update immediately
        setLocalDate(date);

        const eventType =
          field === 'startDate'
            ? SocketEvents.TASK_START_DATE_CHANGE
            : SocketEvents.TASK_END_DATE_CHANGE;
        const dateField = field === 'startDate' ? 'start_date' : 'end_date';

        socket.emit(
          eventType.toString(),
          JSON.stringify({
            task_id: task.id,
            [dateField]: date ? date.format('YYYY-MM-DD') : null,
            parent_task: null,
            time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })
        );

        // Close the date picker after selection
        onActiveDatePickerChange(null);
      },
      [connected, socket, task.id, field, onActiveDatePickerChange, dateValue, rejectPastDate]
    );

    // Handle clear date — use onMouseDown + preventDefault to fire before
    // the DatePicker's onOpenChange(false) which would unmount this button
    const handleClearMouseDown = useCallback(
      (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        handleDateChange(null);
      },
      [handleDateChange]
    );

    // Handle open date picker
    const handleOpenDatePicker = useCallback(() => {
      onActiveDatePickerChange(field);
    }, [field, onActiveDatePickerChange]);

    const isActive = activeDatePicker === field;
    // A finished task's deadline is shown muted, never as overdue.
    const isDone = task.status === 'done' || !!task.completedAt;
    const placeholder = field === 'dueDate' ? t('dueDatePlaceholder', { defaultValue: 'Deadline' }) : t('startDatePlaceholder', { defaultValue: 'Start Date' });
    const clearTitle = field === 'dueDate' ? t('clearDueDate', { defaultValue: 'Clear deadline' }) : t('clearStartDate', { defaultValue: 'Clear start date' });
    const setTitle = field === 'dueDate' ? t('setDueDate', { defaultValue: 'Set deadline' }) : t('setStartDate', { defaultValue: 'Set start date' });

    return (
      <div
        className="flex items-center justify-center px-2 relative group border-r border-gray-200 dark:border-gray-700"
        style={{ width }}
      >
        {isActive ? (
          <div className="w-full relative">
            <DatePicker
              {...taskManagementAntdConfig.datePickerDefaults}
              className="w-full bg-transparent border-none shadow-none"
              value={localDate}
              onChange={handleDateChange}
              placeholder={placeholder}
              disabledDate={withPastDatesDisabled(
                field === 'startDate' ? disabledStartDate : disabledEndDate
              )}
              allowClear={false}
              suffixIcon={null}
              open={true}
              onOpenChange={open => {
                if (!open) {
                  onActiveDatePickerChange(null);
                }
              }}
              autoFocus
            />
            {/* Custom clear button — uses onMouseDown so it fires before the
                DatePicker's blur/onOpenChange which would unmount this element */}
            {localDate && (
              <button
                onMouseDown={handleClearMouseDown}
                className={`absolute right-1 top-1/2 transform -translate-y-1/2 w-4 h-4 flex items-center justify-center rounded-full text-xs ${
                  isDarkMode
                    ? 'text-gray-400 hover:text-gray-200 hover:bg-gray-700'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100'
                }`}
                title={clearTitle}
              >
                <CloseOutlined style={{ fontSize: '10px' }} />
              </button>
            )}
          </div>
        ) : (
          <div
            className={`rounded px-2 py-1 transition-colors text-center ${
              disabled
                ? 'opacity-40 cursor-not-allowed'
                : 'cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700'
            }`}
            onClick={e => {
              if (disabled) return;
              e.stopPropagation();
              handleOpenDatePicker();
            }}
          >
            {localDate && field === 'dueDate' ? (
              <DeadlineDate date={localDate} isDone={isDone} />
            ) : localDate ? (
              <span className="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                {localDate.format('MMM DD, YYYY')}
                {field === 'startDate' && task.start_time && (
                  // The time of day the task was first started (set when it first moved to a doing status).
                  <Tooltip
                    title={t('startedAtTime', {
                      defaultValue: 'Started at {{time}}',
                      time: task.start_time,
                    })}
                  >
                    <span className="ml-1 text-xs text-gray-400 dark:text-gray-500">
                      {task.start_time}
                    </span>
                  </Tooltip>
                )}
              </span>
            ) : (
              <span className="text-sm text-gray-400 dark:text-gray-500 whitespace-nowrap">
                {setTitle}
              </span>
            )}
          </div>
        )}
      </div>
    );
  }
);

DatePickerColumn.displayName = 'DatePickerColumn';