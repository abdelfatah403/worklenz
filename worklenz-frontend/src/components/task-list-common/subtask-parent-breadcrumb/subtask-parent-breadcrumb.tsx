import React from 'react';
import { useTranslation } from 'react-i18next';

interface SubtaskParentBreadcrumbProps {
  /** The parent task's name; nothing is rendered without it. */
  parentName?: string | null;
  /** 'inline' next to the name in the task list, 'block' under the title on a Board card. */
  variant?: 'inline' | 'block';
}

/**
 * "↳ <parent name>" for a subtask listed on its own (its parent is hidden for the viewer, or filtered
 * out). Plain text, never a link: the viewer may not be allowed to open the parent.
 */
export const SubtaskParentBreadcrumb: React.FC<SubtaskParentBreadcrumbProps> = ({
  parentName,
  variant = 'inline',
}) => {
  const { t } = useTranslation('task-list-table');
  if (!parentName) return null;

  return (
    <span
      className={`text-xs text-gray-400 dark:text-gray-500 truncate min-w-0 ${
        variant === 'block' ? 'block' : 'flex-shrink'
      }`}
      style={variant === 'inline' ? { whiteSpace: 'nowrap', maxWidth: '45%' } : undefined}
      title={parentName}
      aria-label={t('parentTaskBreadcrumb', { defaultValue: 'Subtask of {{name}}', name: parentName })}
      data-testid="subtask-parent-breadcrumb"
    >
      {`↳ ${parentName}`}
    </span>
  );
};

export default SubtaskParentBreadcrumb;
