import { COLUMN_KEYS } from '@/features/tasks/tasks.slice';

export type ColumnStyle = {
  width: string;
  position?: 'static' | 'relative' | 'absolute' | 'sticky' | 'fixed';
  left?: number;
  backgroundColor?: string;
  zIndex?: number;
  flexShrink?: number;
  minWidth?: string;
  maxWidth?: string;
};

// Extended column configuration type that includes all possible properties
export interface ColumnConfig {
  id: string;
  label: string;
  width: string;
  key?: string;
  isSticky?: boolean;
  minWidth?: string;
  maxWidth?: string;
  isCustom?: boolean;
  custom_column?: boolean;
  custom_column_obj?: any;
  name?: string;
  uuid?: string;
  [key: string]: unknown;
}

// Type for add task row items that are mixed with regular tasks
export interface AddTaskRowItem {
  id: string;
  isAddTaskRow: true;
  groupId: string;
  groupType: string;
  groupValue: string;
  projectId?: string;
  rowId: string;
  autoFocus?: boolean;
  isInsertMode?: boolean;
  insertAfterTaskId?: string | null;
}

// Base column configuration
/** The Approval column is not a user-toggled field: it follows the organization's approval setting. */
export const APPROVAL_COLUMN_KEY = 'APPROVAL';

export const BASE_COLUMNS: ColumnConfig[] = [
  { id: 'dragHandle', label: '', width: '20px', isSticky: true, key: 'dragHandle' },
  { id: 'checkbox', label: '', width: '28px', isSticky: true, key: 'checkbox' },
  {
    id: 'taskKey',
    label: 'keyColumn',
    width: '100px',
    isSticky: true,
    key: COLUMN_KEYS.KEY,
    minWidth: '100px',
    maxWidth: '150px',
  },
  {
    id: 'title',
    label: 'taskColumn',
    width: '350px',
    isSticky: true,
    key: COLUMN_KEYS.NAME,
    minWidth: '200px',
  },
  {
    id: 'description',
    label: 'descriptionColumn',
    width: '260px',
    key: COLUMN_KEYS.DESCRIPTION,
    minWidth: '200px',
    maxWidth: '600px',
  },
  // Default order: who and what state first, then labels and dates, the tracking columns last
  { id: 'assignees', label: 'assigneesColumn', width: '150px', key: COLUMN_KEYS.ASSIGNEES },
  { id: 'status', label: 'statusColumn', width: '140px', key: COLUMN_KEYS.STATUS },
  { id: 'priority', label: 'priorityColumn', width: '120px', key: COLUMN_KEYS.PRIORITY },
  { id: 'epic', label: 'epicColumn', width: '180px', key: 'EPIC' },
  {
    id: 'labels',
    label: 'labelsColumn',
    width: '270px',
    key: COLUMN_KEYS.LABELS,
    maxWidth: '400px',
  },
  { id: 'phase', label: 'phaseColumn', width: '120px', key: COLUMN_KEYS.PHASE },
  { id: 'points', label: 'pointsColumn', width: '90px', key: 'POINTS' },
  { id: 'startDate', label: 'startDateColumn', width: '170px', key: COLUMN_KEYS.START_DATE },
  { id: 'dueDate', label: 'dueDateColumn', width: '140px', key: COLUMN_KEYS.DUE_DATE },
  { id: 'dueTime', label: 'dueTimeColumn', width: '120px', key: COLUMN_KEYS.DUE_TIME },
  { id: 'estimation', label: 'estimationColumn', width: '120px', key: COLUMN_KEYS.ESTIMATION },
  { id: 'progress', label: 'progressColumn', width: '120px', key: COLUMN_KEYS.PROGRESS },
  {
    id: 'timeTracking',
    label: 'timeTrackingColumn',
    width: '120px',
    key: COLUMN_KEYS.TIME_TRACKING,
  },
  // Shown while the organization requires an approval before Done (useTaskListColumns).
  { id: 'approval', label: 'approvalColumn', width: '170px', key: APPROVAL_COLUMN_KEY, minWidth: '140px' },
  { id: 'reporter', label: 'reporterColumn', width: '120px', key: COLUMN_KEYS.REPORTER },
  {
    id: 'completedDate',
    label: 'completedDateColumn',
    width: '140px',
    key: COLUMN_KEYS.COMPLETED_DATE,
  },
  { id: 'createdDate', label: 'createdDateColumn', width: '140px', key: COLUMN_KEYS.CREATED_DATE },
  { id: 'lastUpdated', label: 'lastUpdatedColumn', width: '140px', key: COLUMN_KEYS.LAST_UPDATED },
  {
    id: 'attachments',
    label: 'attachmentsColumn',
    width: '120px',
    key: COLUMN_KEYS.ATTACHMENTS,
  },
  {
    id: 'comments',
    label: 'commentsColumn',
    width: '240px',
    key: COLUMN_KEYS.COMMENTS,
    minWidth: '160px',
    maxWidth: '400px',
  },
] as const;

export type BaseColumn = typeof BASE_COLUMNS[number];
