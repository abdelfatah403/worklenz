import { IProjectViewModel } from '@/types/project/projectViewModel.types';
import { getTaskProgressTitle } from '@/utils/project-list-utils';
import { Tooltip } from '@/shared/antd-imports';

/** A slim bar with the percent after it; green once the project is nearly done. */
export const ProgressListProgress: React.FC<{ record: IProjectViewModel }> = ({ record }) => {
  const percent = Math.max(0, Math.min(100, Math.round(record.progress ?? 0)));
  return (
    <Tooltip title={getTaskProgressTitle(record)}>
      <div
        className={`project-progress-slim${percent >= 80 ? ' is-near-done' : ''}`}
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span className="project-progress-slim__track">
          <i style={{ width: `${percent}%` }} />
        </span>
        <span className="project-progress-slim__value">{percent}%</span>
      </div>
    </Tooltip>
  );
};
