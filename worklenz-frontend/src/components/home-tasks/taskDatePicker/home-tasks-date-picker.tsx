import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { DatePicker } from '@/shared/antd-imports';
import dayjs from 'dayjs';
import calendar from 'dayjs/plugin/calendar';
import type { Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useEffect, useState, useMemo, useRef } from 'react';
import { useSetTaskDeadline } from './useSetTaskDeadline';
import { getDueDateStatus, getDueDateAriaLabel } from '@/utils/dueDateColorHelper';
import { useDeadlineColors } from '@/components/task-deadline/deadline-colors';
import { usePastTaskDateGuard } from '@/components/task-deadline/usePastTaskDateGuard';
import { getDeadlineState, withPastDatesDisabled } from '@/utils/task-date-rules';
import './home-tasks-date-picker.css';

// Extend dayjs with the calendar plugin
dayjs.extend(calendar);

type HomeTasksDatePickerProps = {
  record: IProjectTask;
  /** Leaves a deadline that is still ahead in the plain text colour, so only today and overdue stand out. */
  isQuiet?: boolean;
  /** How to write the deadline, instead of "Today" or "Dec 18". */
  formatDate?: (date: Dayjs) => string;
};

const HomeTasksDatePicker = ({ record, isQuiet = false, formatDate }: HomeTasksDatePickerProps) => {
  const setTaskDeadline = useSetTaskDeadline();
  const { t } = useTranslation('home');
  const { rejectPastDate } = usePastTaskDateGuard();
  const deadlineColors = useDeadlineColors();

  const wrapperRef = useRef<HTMLDivElement>(null);

  // Use useMemo to avoid re-renders when record.end_date is the same
  const initialDate = useMemo(
    () => (record.end_date ? dayjs(record.end_date, 'YYYY-MM-DD') : null),
    [record.end_date]
  );

  const [selectedDate, setSelectedDate] = useState<Dayjs | null>(initialDate);

  // Update selected date when record changes
  useEffect(() => {
    setSelectedDate(initialDate);
  }, [initialDate]);

  const handleEndDateChanged = (value: Dayjs | null, task: IProjectTask) => {
    // A new deadline in the past is never sent (the server refuses it too). Clearing is allowed.
    if (rejectPastDate(value, selectedDate)) return;
    setSelectedDate(value);
    setTaskDeadline(task, value?.format('YYYY-MM-DD') ?? null);
  };

  // Function to dynamically format the date based on the calendar rules
  const getFormattedDate = (date: Dayjs | null) => {
    if (!date) return '';

    return date.calendar(null, {
      sameDay: '[Today]',
      nextDay: '[Tomorrow]',
      nextWeek: 'MMM DD',
      lastDay: '[Yesterday]',
      lastWeek: 'MMM DD',
      sameElse: date.year() === dayjs().year() ? 'MMM DD' : 'MMM DD, YYYY',
    });
  };

  // Get due date status and color
  const dueDateStatus = useMemo(() => getDueDateStatus(selectedDate), [selectedDate]);
  // Same Deadline colours as the task list, drawer and board (accent / today / overdue / done).
  const isDone = !!record.status_category?.is_done || !!record.completed_at;
  const dueDateColor = useMemo(() => {
    if (!selectedDate) return undefined;
    const state = getDeadlineState(selectedDate, isDone);
    return isQuiet && state === 'normal' ? undefined : deadlineColors.tones[state].color;
  }, [selectedDate, isDone, isQuiet, deadlineColors]);
  const ariaLabel = useMemo(() => getDueDateAriaLabel(dueDateStatus), [dueDateStatus]);

  // Apply color directly to input element after render
  useEffect(() => {
    const applyColor = () => {
      if (wrapperRef.current) {
        const input = wrapperRef.current.querySelector('input');
        if (input) {
          if (dueDateColor) {
            input.style.setProperty('color', dueDateColor, 'important');
          } else {
            input.style.removeProperty('color');
          }
        }
      }
    };

    // Apply immediately
    applyColor();

    // Also apply after a small delay to ensure DOM is ready
    const timer = setTimeout(applyColor, 0);
    return () => clearTimeout(timer);
  }, [dueDateColor, selectedDate]);

  return (
    <div ref={wrapperRef} className="due-date-wrapper" style={{ color: dueDateColor }}>
      <DatePicker
        className="due-date-picker"
        allowClear
        disabledDate={withPastDatesDisabled(
          record.start_date ? current => current.isBefore(dayjs(record.start_date)) : undefined
        )}
        placeholder={t('tasks.dueDatePlaceholder', { defaultValue: 'Set Deadline' })}
        value={selectedDate}
        onChange={value => handleEndDateChanged(value || null, record || null)}
        format={formatDate ?? getFormattedDate}
        style={{
          width: '100%',
          color: dueDateColor,
        }}
        inputReadOnly
        variant={'borderless'}
        suffixIcon={null}
        aria-label={ariaLabel || undefined}
      />
    </div>
  );
};

export default HomeTasksDatePicker;
