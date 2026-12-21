import React from 'react';

import { ProjectListFieldKey } from '@/types/project-list-field.types';

export interface SkeletonColumn {
  key: string;
  title?: React.ReactNode;
  width?: number | string;
}

/** Slightly different bar lengths per row, so the placeholder doesn't look like a grid of copies. */
const WIDTHS = [72, 54, 86, 63, 78, 48, 92, 58];

const Bar: React.FC<{ width: number | string; height?: number }> = ({ width, height = 10 }) => (
  <span className="pp-skel pp-skel--bar" style={{ width, height }} />
);

const Person: React.FC<{ row: number }> = ({ row }) => (
  <span className="pp-skel-cell">
    <span className="pp-skel pp-skel--circle" />
    <Bar width={`${WIDTHS[(row + 3) % WIDTHS.length]}%`} />
  </span>
);

const cellFor = (key: string, row: number): React.ReactNode => {
  const width = WIDTHS[row % WIDTHS.length];
  switch (key) {
    case ProjectListFieldKey.FAVORITE:
      return <span className="pp-skel pp-skel--icon" />;
    case ProjectListFieldKey.NAME:
    case 'NAME':
      return (
        <span className="pp-skel-cell">
          <span className="pp-skel pp-skel--tile" />
          <Bar width={`${width}%`} height={12} />
        </span>
      );
    case ProjectListFieldKey.PROJECT_TYPE:
      return (
        <span className="pp-skel-cell">
          <span className="pp-skel pp-skel--dot" />
          <Bar width={`${WIDTHS[(row + 1) % WIDTHS.length]}%`} />
        </span>
      );
    case ProjectListFieldKey.PRIORITY:
      return <span className="pp-skel pp-skel--pill" style={{ width: 54 }} />;
    case ProjectListFieldKey.STATUS:
      return <span className="pp-skel pp-skel--pill" style={{ width: 82 }} />;
    case ProjectListFieldKey.TASKS_PROGRESS:
      return (
        <span className="pp-skel-cell">
          <Bar width="70%" height={6} />
          <Bar width={26} />
        </span>
      );
    case ProjectListFieldKey.PROJECT_MANAGER:
    case ProjectListFieldKey.EXTERIOR_OWNER:
    case ProjectListFieldKey.INTERIOR_OWNER:
    case ProjectListFieldKey.PHASE_OWNERS:
      return <Person row={row} />;
    case 'actions':
      return (
        <span className="pp-skel-cell pp-skel-cell--end">
          <span className="pp-skel pp-skel--icon" />
          <span className="pp-skel pp-skel--icon" />
        </span>
      );
    default:
      return <Bar width={`${Math.max(40, width - 20)}%`} />;
  }
};

interface ProjectsTableSkeletonProps {
  columns: SkeletonColumn[];
  rows?: number;
  /** Shows the real column titles above the placeholder rows. */
  showHeader?: boolean;
  label: string;
}

/** Placeholder rows shaped like the projects table while it loads. */
export const ProjectsTableSkeleton: React.FC<ProjectsTableSkeletonProps> = ({
  columns,
  rows = 8,
  showHeader = true,
  label,
}) => (
  <div className="pp-skel-table" role="status" aria-busy="true" aria-label={label}>
    <table>
      <colgroup>
        {columns.map(column => (
          <col key={column.key} style={{ width: column.width }} />
        ))}
      </colgroup>
      {showHeader && (
        <thead>
          <tr>
            {columns.map(column => (
              <th key={column.key}>{column.title}</th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {Array.from({ length: rows }, (_, row) => (
          <tr key={row}>
            {columns.map(column => (
              <td key={column.key}>{cellFor(column.key, row)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
