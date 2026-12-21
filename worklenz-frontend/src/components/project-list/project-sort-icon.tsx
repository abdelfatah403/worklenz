import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';
import type { SortOrder } from 'antd/es/table/interface';

/** The small sort mark right after a projects-table column title. */
export const projectSortIcon = ({ sortOrder }: { sortOrder: SortOrder }) =>
  sortOrder === 'ascend' ? (
    <ChevronUp size={13} aria-hidden />
  ) : sortOrder === 'descend' ? (
    <ChevronDown size={13} aria-hidden />
  ) : (
    <ChevronsUpDown size={13} aria-hidden className="project-sort-icon--idle" />
  );
