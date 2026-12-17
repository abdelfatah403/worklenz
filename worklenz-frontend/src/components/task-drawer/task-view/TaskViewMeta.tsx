import React from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { formatDate, fromNow } from '@/utils/dateUtils';

const safe = (format: () => string) => {
  try {
    return format();
  } catch {
    return '';
  }
};

/** "Created 2 days ago by Osama · Updated 5 minutes ago", quietly at the end of the task. */
export const TaskViewMeta: React.FC = () => {
  const { t, i18n } = useTranslation('task-drawer/task-drawer');
  const task = useAppSelector(state => state.taskDrawerReducer.taskFormViewModel?.task);
  if (!task?.created_at) return null;

  const created = safe(() => fromNow(task.created_at as string, i18n.language));
  const updated = task.updated_at ? safe(() => fromNow(task.updated_at as string, i18n.language)) : '';

  return (
    <p className="task-view__meta">
      <Tooltip title={safe(() => formatDate(task.created_at as string, 'LLL', i18n.language)) || undefined}>
        <span>
          {task.reporter
            ? t('taskInfoTab.comments.createdBy', {
                defaultValue: 'Created {{time}} by {{user}}',
                time: created,
                user: task.reporter,
              })
            : t('taskInfoTab.comments.createdTime', { defaultValue: 'Created {{time}}', time: created })}
        </span>
      </Tooltip>
      {updated && (
        <Tooltip title={safe(() => formatDate(task.updated_at as string, 'LLL', i18n.language)) || undefined}>
          <span>
            {t('taskInfoTab.comments.updatedTime', { defaultValue: 'Updated {{time}}', time: updated })}
          </span>
        </Tooltip>
      )}
    </p>
  );
};
