import { lineDirection } from '@/utils/text-direction';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { Popover } from '@/shared/antd-imports';
import type { IHomeLateTask } from '@/types/home/home-page.types';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';

interface LateTasksProps {
  tasks: IHomeLateTask[];
  /** All late tasks (the list holds at most the oldest 20). */
  count: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * The "late" number of a teammate, made clickable: one late task opens straight in the task drawer,
 * more open a list of them (oldest first) to pick from.
 */
const LateTasks = ({ tasks, count, className, children }: LateTasksProps) => {
  const { t } = useTranslation('home');
  const openTask = useOpenHomeTask();
  const [open, setOpen] = useState(false);
  if (!tasks.length) return <div className={className}>{children}</div>;

  const show = (task: IHomeLateTask) => {
    setOpen(false);
    openTask(task.id, task.project_id);
  };
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();
  const label = t('myTeam.openLate', { defaultValue: 'Open the late tasks' });

  if (tasks.length === 1 && count === 1)
    return (
      <button
        type="button"
        className={`my-team__late-btn ${className ?? ''}`}
        aria-label={label}
        title={tasks[0].name}
        onClick={event => {
          stop(event);
          show(tasks[0]);
        }}
        onKeyDown={stop}
      >
        {children}
      </button>
    );

  const list = (
    <div className="my-team__late-list" onClick={stop}>
      {tasks.map(task => (
        <button
          key={task.id}
          type="button"
          className="my-team__late-item"
          onClick={() => show(task)}
        >
          <span className="my-team__late-name" {...lineDirection(task.name)}>{task.name}</span>
          <span className="my-team__late-meta">
            {task.project_name}
            {task.end_date ? ` · ${dayjs(task.end_date).format('D MMM')}` : ''}
          </span>
        </button>
      ))}
      {count > tasks.length && (
        <div className="my-team__late-more">
          {t('myTeam.lateMore', { count: count - tasks.length, defaultValue: '+{{count}} more' })}
        </div>
      )}
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="bottom"
      title={t('myTeam.lateTitle', { count, defaultValue: '{{count}} late tasks' })}
      content={list}
      overlayClassName="my-team__late-pop"
    >
      <button
        type="button"
        className={`my-team__late-btn ${className ?? ''}`}
        aria-label={label}
        onClick={stop}
        onKeyDown={stop}
      >
        {children}
      </button>
    </Popover>
  );
};

export default LateTasks;
