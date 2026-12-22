import React from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@/shared/antd-imports';

interface GroupProgressBarProps {
  todoProgress: number;
  doingProgress: number;
  doneProgress: number;
  groupType: string;
}

const GroupProgressBar: React.FC<GroupProgressBarProps> = ({
  todoProgress,
  doingProgress,
  doneProgress,
  groupType,
}) => {
  const { t } = useTranslation('task-management');

  // Only show for priority and phase grouping
  if (groupType !== 'priority' && groupType !== 'phase') {
    return null;
  }

  const total = (todoProgress || 0) + (doingProgress || 0) + (doneProgress || 0);

  // Don't show if no progress values exist
  if (total === 0) {
    return null;
  }

  // Tooltip content with all values in rows
  const tooltipContent = (
    <div>
      <div>
        {t('todo')}: {todoProgress || 0}%
      </div>
      <div>
        {t('inProgress')}: {doingProgress || 0}%
      </div>
      <div>
        {t('done')}: {doneProgress || 0}%
      </div>
    </div>
  );

  // One clean bar of the done share, then the number; the tooltip keeps the full breakdown
  const donePercent = Math.round(doneProgress || 0);

  return (
    <Tooltip title={tooltipContent} placement="top">
      <div className="flex items-center gap-2.5">
        <div
          className="tl-group-progress w-28 h-1.5 rounded-full overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={donePercent}
        >
          <div
            className="h-full rounded-full bg-green-500 transition-all duration-300"
            style={{ width: `${donePercent}%` }}
          />
        </div>
        <span className="text-xs text-gray-600 dark:text-gray-400 whitespace-nowrap font-medium">
          {donePercent}% {t('done')}
        </span>
      </div>
    </Tooltip>
  );
};

export default GroupProgressBar;
