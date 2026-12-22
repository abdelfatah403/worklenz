import React from 'react';
import { ITaskStatus } from '@/types/tasks/taskStatus.types';

interface StatusCircleProps {
  status?: ITaskStatus;
  size?: number;
}

export type StatusStage = 'todo' | 'doing' | 'done';

export const getStatusStage = (status?: ITaskStatus): StatusStage => {
  if (status?.is_done) return 'done';
  return /doing|progress/i.test(status?.category_name || '') ? 'doing' : 'todo';
};

/** Solid #RRGGBB: status colours can carry a two-character alpha at the end. */
export const statusColor = (status?: ITaskStatus): string =>
  (status?.color_code || '#8a94a3').slice(0, 7);

/** A task's status as a circle: empty to do, half filled in progress, filled with a check when done. */
const StatusCircle: React.FC<StatusCircleProps> = ({ status, size = 24 }) => {
  const stage = getStatusStage(status);
  const color = statusColor(status);

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      {stage === 'done' ? (
        <>
          <circle cx="12" cy="12" r="10" fill="var(--pt-done)" />
          <path
            d="m8 12.3 2.800 2.800L16 9.500"
            stroke="#fff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <circle
            cx="12"
            cy="12"
            r="9"
            stroke={stage === 'doing' ? color : 'var(--pt-ring)'}
            strokeWidth="2"
          />
          {stage === 'doing' && <path d="M12 7a5 5 0 0 1 0 10z" fill={color} />}
        </>
      )}
    </svg>
  );
};

export default StatusCircle;
