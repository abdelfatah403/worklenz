import React from 'react';
import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import { dayjs, Tooltip } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { findTaskStatus } from '@/hooks/useTaskStatusChange';
import { IGroupBy } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { IssueTypeBadge } from '@/components/projects/software/issue-type-badge';
import { SubtaskParentBreadcrumb } from '@/components/task-list-common/subtask-parent-breadcrumb/subtask-parent-breadcrumb';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { softChipStyle } from '@/utils/soft-chip';
import { getDeadlineState } from '@/utils/task-date-rules';
import { textDirection } from '@/utils/text-direction';
import TaskProgressCircle from './TaskProgressCircle';

/** A board card's phase or status, name, priority, labels and progress. Desktop and phone share it. */
const BoardCardDetails: React.FC<{ task: IProjectTask }> = ({ task }) => {
  const { t } = useTranslation('kanban-board');
  const isSoftwareProject = useAppSelector(state =>
    isSoftwareProjectType(state.projectReducer.project?.project_type)
  );
  const statusList = useAppSelector(state => state.taskStatusReducer.status);
  const phaseList = useAppSelector(state => state.phaseReducer.phaseList);
  const groupBy = useAppSelector(state => state.enhancedKanbanReducer.groupBy);
  const context = (() => {
    if (task.is_parent_container) return null;
    if (groupBy === IGroupBy.STATUS) {
      // Tasks without a phase come with a placeholder name that isn't one of the project's phases
      const phase = phaseList.find(item => item.name === task.phase_name);
      return phase
        ? { name: phase.name, color: solidColor(phase.color_code) || '#8a94a3' }
        : null;
    }
    const status = findTaskStatus(statusList, task.status_id || task.status);
    return status?.name
      ? { name: status.name, color: solidColor(status.color_code) || '#8a94a3' }
      : null;
  })();

  const priorityLevel =
    !task.is_parent_container && typeof task.priority_value === 'number'
      ? PRIORITY_LEVELS[task.priority_value]
      : undefined;
  const progress = task.complete_ratio ?? task.progress ?? 0;
  const isUnderway = progress > 0 && progress < 100;

  return (
    <>
      {isSoftwareProject && !task.is_parent_container && (
        <div className="kb-card__issue">
          <IssueTypeBadge type={task.parent_task_id ? 'subtask' : (task.issue_type ?? 'task')} />
          {task.task_key && <span>{task.task_key}</span>}
          {task.is_blocked && (
            <Tooltip
              title={t('blockedTooltip', { defaultValue: 'This issue is flagged as blocked' })}
            >
              <span className="kb-card__blocked">
                <Flag size={12} aria-hidden />
                {t('blockedFlag', { defaultValue: 'Blocked' })}
              </span>
            </Tooltip>
          )}
        </div>
      )}
      {/* Where the task belongs in the other direction: its phase, or its status when the
          columns aren't statuses */}
      {context && (
        <div className="kb-card__context">
          <i style={{ background: context.color }} aria-hidden />
          <span>{decodeHtmlEntities(context.name)}</span>
        </div>
      )}

      <div className="kb-card__title" dir={textDirection(task.name)}>
        {decodeHtmlEntities(task.name)}
      </div>
      {task.parent_task_id && (
        <SubtaskParentBreadcrumb
          parentName={task.parent_task_name ? decodeHtmlEntities(task.parent_task_name) : null}
          variant="block"
        />
      )}

      {(priorityLevel || !!task.labels?.length || isUnderway) && (
        <div className="kb-card__chips">
          {priorityLevel && (
            <span
              className="soft-chip"
              style={softChipStyle(solidColor(task.priority_color))}
              title={t('priorityTooltip', {
                defaultValue: 'Priority: {{level}}',
                level: t(priorityLevel.labelKey, { defaultValue: priorityLevel.defaultLabel }),
              })}
            >
              {t(priorityLevel.labelKey, { defaultValue: priorityLevel.defaultLabel })}
            </span>
          )}
          {task.labels?.map(label => (
            <span
              key={label.id}
              className="soft-chip"
              style={softChipStyle(solidColor(label.color_code || label.color))}
            >
              {decodeHtmlEntities(label.name)}
            </span>
          ))}
          {isUnderway && <TaskProgressCircle task={task} size={22} />}
        </div>
      )}
    </>
  );
};

/** The card's deadline: "Dec 19", in another year with the year, and how late it is. */
export const BoardCardDate: React.FC<{ task: IProjectTask }> = ({ task }) => {
  const { t } = useTranslation('kanban-board');
  const { deadline, state } = getCardDeadline(task);
  if (!deadline) return <>{t('noDueDate', { defaultValue: 'No deadline' })}</>;

  return (
    <>
      <span>{deadline.format(deadline.isSame(dayjs(), 'year') ? 'MMM D' : 'MMM D, YYYY')}</span>
      {state === 'overdue' && (
        <small>
          {t('daysLate', {
            count: dayjs().startOf('day').diff(deadline, 'day'),
            defaultValue_one: '{{count}} day late',
            defaultValue_other: '{{count}} days late',
            defaultValue: '{{count}} days late',
          })}
        </small>
      )}
    </>
  );
};

export const isCardDone = (task: IProjectTask): boolean =>
  !!task.status_category?.is_done || !!task.completed_at;

export const getCardDeadline = (task: IProjectTask) => {
  const deadline = task.end_date ? dayjs(task.end_date.slice(0, 10), 'YYYY-MM-DD') : null;
  return { deadline, state: getDeadlineState(deadline, isCardDone(task)) };
};

type PriorityLevelKey = 'low' | 'medium' | 'high' | 'critical';

const PRIORITY_LEVELS: Record<number, { labelKey: PriorityLevelKey; defaultLabel: string }> = {
  0: { labelKey: 'low', defaultLabel: 'Low' },
  1: { labelKey: 'medium', defaultLabel: 'Medium' },
  2: { labelKey: 'high', defaultLabel: 'High' },
  3: { labelKey: 'critical', defaultLabel: 'Critical' },
};

/** #RRGGBB: some colours carry a two-character alpha at the end. */
const solidColor = (color?: string | null): string | undefined => color?.slice(0, 7);

export default BoardCardDetails;
