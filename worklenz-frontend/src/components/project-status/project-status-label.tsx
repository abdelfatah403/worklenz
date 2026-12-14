import React from 'react';
import { ColorDot } from '@/components/common/color-dot';
import { getProjectStatusDotColor } from '@/lib/project/project-statuses';

interface ProjectStatusLabelProps {
  name?: string | null;
  /** The status color stored in the database, used for statuses without a dot color of their own. */
  fallbackColor?: string | null;
}

/** Colored dot followed by the project status name; "—" when the project has no status. */
export const ProjectStatusLabel: React.FC<ProjectStatusLabelProps> = ({ name, fallbackColor }) => {
  const label = name?.trim();
  if (!label) return <span>—</span>;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
      <ColorDot color={getProjectStatusDotColor(label, fallbackColor)} testId="project-status-dot" />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {label}
      </span>
    </span>
  );
};
