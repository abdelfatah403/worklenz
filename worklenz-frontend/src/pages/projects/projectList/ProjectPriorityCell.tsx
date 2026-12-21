import React from 'react';

import { IProjectViewModel } from '@/types/project/projectViewModel.types';

const EMPTY_STYLE: React.CSSProperties = { color: 'var(--ant-color-text-quaternary)' };

const BADGE_STYLE: React.CSSProperties = {
  display: 'inline-block',
  padding: '2px 9px',
  borderRadius: 6,
  fontSize: 12,
  fontWeight: 600,
  lineHeight: '18px',
};

interface ProjectPriorityCellProps {
  record: IProjectViewModel;
  /**
   * Passed down rather than read per cell: the column builder subscribes to the
   * theme once for the whole table, so switching themes doesn't cost one store
   * subscription (or one `document.documentElement` read) per visible row.
   */
  isDarkMode: boolean;
}

const ProjectPriorityCellComponent: React.FC<ProjectPriorityCellProps> = ({
  record,
  isDarkMode,
}) => {
  if (!record.priority_name) return <span style={EMPTY_STYLE}>—</span>;

  const color =
    (isDarkMode ? record.priority_color_dark : record.priority_color) ?? record.priority_color;
  if (!color) return <span style={BADGE_STYLE}>{record.priority_name}</span>;

  // A soft tint of the priority's color with the text in a deeper shade of it.
  return (
    <span
      style={{
        ...BADGE_STYLE,
        background: `color-mix(in srgb, ${color} ${isDarkMode ? 26 : 15}%, transparent)`,
        color: `color-mix(in srgb, ${color} ${isDarkMode ? 85 : 78}%, ${isDarkMode ? '#fff' : '#000'})`,
      }}
    >
      {record.priority_name}
    </span>
  );
};

export const ProjectPriorityCell = React.memo(ProjectPriorityCellComponent);
ProjectPriorityCell.displayName = 'ProjectPriorityCell';
