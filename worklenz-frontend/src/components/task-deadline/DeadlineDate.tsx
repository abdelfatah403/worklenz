import React, { memo } from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';

import { ClockCircleOutlined, ExclamationCircleFilled } from '@/shared/antd-imports';
import { DeadlineState, getDeadlineState, TaskDateInput } from '@/utils/task-date-rules';
import { useDeadlineColors } from './deadline-colors';

interface DeadlineDateProps {
  /** The task's deadline (YYYY-MM-DD, a date or a dayjs value). Nothing is rendered without one. */
  date: TaskDateInput;
  /** TRUE when the task is in a Done status: the deadline is shown muted, never as overdue. */
  isDone?: boolean;
  /** dayjs format of the visible date. */
  format?: string;
  /** Overrides the visible text (e.g. "Today", "Tomorrow"); the state colours still apply. */
  label?: React.ReactNode;
  /** Font size in px (the list uses 14, cards 12). */
  fontSize?: number;
  className?: string;
}

/**
 * A task's deadline in its own colours: volcano accent normally, orange when it is due today,
 * strong red with an icon when it is overdue and the task is not done, muted when the task is done.
 */
export const DeadlineDate: React.FC<DeadlineDateProps> = memo(
  ({ date, isDone = false, format = 'MMM DD, YYYY', label, fontSize = 14, className }) => {
    const { t } = useTranslation('task-list-table');
    const colors = useDeadlineColors();

    const state = getDeadlineState(date, isDone);
    if (state === 'none') return null;

    const tone = colors.tones[state];
    const day = typeof date === 'string' ? dayjs(date.slice(0, 10), 'YYYY-MM-DD') : dayjs(date);
    const text = day.format(format);
    const stateLabel = getStateLabel(state, t);
    const hasTint = state === 'today' || state === 'overdue';
    const description = `${t('dueDateColumn', { defaultValue: 'Deadline' })}: ${text}${stateLabel ? ` (${stateLabel})` : ''}`;

    return (
      <span
        className={className}
        data-deadline-state={state}
        title={description}
        aria-label={description}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          maxWidth: '100%',
          whiteSpace: 'nowrap',
          fontSize,
          lineHeight: 1.4,
          color: tone.color,
          backgroundColor: tone.background,
          fontWeight: tone.fontWeight,
          borderRadius: 4,
          padding: hasTint ? '1px 6px' : 0,
        }}
      >
        {state === 'overdue' && <ExclamationCircleFilled aria-hidden style={{ fontSize: fontSize - 2 }} />}
        {state === 'today' && <ClockCircleOutlined aria-hidden style={{ fontSize: fontSize - 2 }} />}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label ?? text}</span>
      </span>
    );
  }
);

DeadlineDate.displayName = 'DeadlineDate';

type Translate = (key: string, options: { defaultValue: string }) => string;

const getStateLabel = (state: DeadlineState, t: Translate): string => {
  if (state === 'overdue') return t('deadlineOverdue', { defaultValue: 'Overdue' });
  if (state === 'today') return t('deadlineDueToday', { defaultValue: 'Due today' });
  return '';
};
