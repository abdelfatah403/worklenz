import React from 'react';
import dayjs from 'dayjs';
import { useDroppable } from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@/shared/antd-imports';
import type { IMyTasksOverview } from '@/types/home/home-page.types';
import { formatWeekdayDate } from '../home-widgets/homeDates';
import { buildStrip, isDayKey, type StripColumn, type StripKey } from './stripColumns';

interface TaskStripProps {
  overview: IMyTasksOverview;
  selected: StripKey | null;
  onSelect: (key: StripKey | null) => void;
}

/**
 * How full the next two weeks are: a column per day with a block for every task due on it, in its
 * project's colour. A click lists only that day, and a task dropped on a day gets that deadline.
 */
export const TaskStrip: React.FC<TaskStripProps> = ({ overview, selected, onSelect }) => {
  const { t } = useTranslation('home');
  return (
    <div
      className="home-panel task-strip"
      role="group"
      aria-label={t('myTasksView.stripLabel', { defaultValue: 'Tasks by deadline' })}
    >
      {buildStrip(overview).map(column => (
        <StripCell
          key={column.key}
          column={column}
          today={overview.today}
          isSelected={selected === column.key}
          onClick={() => onSelect(selected === column.key ? null : column.key)}
        />
      ))}
    </div>
  );
};

interface StripCellProps {
  column: StripColumn;
  today: string;
  isSelected: boolean;
  onClick: () => void;
}

const StripCell: React.FC<StripCellProps> = ({ column: { key, count, blocks }, today, isSelected, onClick }) => {
  const { t } = useTranslation('home');
  const isDay = isDayKey(key);
  const isToday = key === today;
  // There is no one day for "late" and "later", so nothing can be moved there.
  const { setNodeRef, isOver } = useDroppable({ id: key, disabled: !isDay && key !== 'none' });

  const date = dayjs(key, 'YYYY-MM-DD').locale(dayjs.locale());
  const isWeekend = isDay && (date.day() === 0 || date.day() === 6);
  const labels: Record<string, string> = {
    late: t('myTasksView.late', { defaultValue: 'Late' }),
    later: t('tasks.later', { defaultValue: 'Later' }),
    none: t('myTasksView.noDate', { defaultValue: 'No date' }),
    [today]: t('tasks.today', { defaultValue: 'Today' }),
  };
  const label = labels[key] ?? date.format('ddd');
  const taskCount = t('week.taskCount', { defaultValue: '{{count}} tasks', count });

  const className = [
    'task-strip__cell',
    isToday && 'is-today',
    isWeekend && 'is-weekend',
    key === 'late' && count > 0 && 'is-late',
    isSelected && 'is-selected',
    isOver && 'is-over',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Tooltip title={count > 0 ? taskCount : undefined} mouseEnterDelay={0.4}>
      <button
        ref={setNodeRef}
        type="button"
        className={className}
        aria-pressed={isSelected}
        aria-label={`${isDay && !isToday ? formatWeekdayDate(date) : label}: ${taskCount}`}
        onClick={onClick}
      >
        <span>{label}</span>
        <strong>{isDay ? date.date() : count}</strong>
        <span className="task-strip__blocks" aria-hidden>
          {isOver && <i className="is-new" />}
          {blocks.map((color, index) => (
            <i key={index} style={{ '--project': color || 'var(--home-accent)' } as React.CSSProperties} />
          ))}
        </span>
      </button>
    </Tooltip>
  );
};
