import React from 'react';
import { getProjectStatusDotColor } from '@/lib/project/project-statuses';

interface ProjectStatusPillProps {
  name?: string | null;
  /** The status color stored in the database, used for statuses without a dot color of their own. */
  fallbackColor?: string | null;
}

/** The project's status as a soft pill in the status color (projects page); "—" without one. */
export const ProjectStatusPill: React.FC<ProjectStatusPillProps> = ({ name, fallbackColor }) => {
  const label = name?.trim();
  if (!label) return <span className="project-cell-empty">—</span>;
  const color = getProjectStatusDotColor(label, fallbackColor) || '#8a94a3';
  return (
    <span className="project-status-pill" style={{ '--status-color': color } as React.CSSProperties}>
      {label}
    </span>
  );
};
