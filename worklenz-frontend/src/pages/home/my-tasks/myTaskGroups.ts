import dayjs, { type Dayjs } from 'dayjs';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { getDayGroup, type HomeDayGroup } from '../home-widgets/homeDates';

export type MyTaskGrouping = 'none' | 'deadline' | 'project' | 'status' | 'priority';
export type MyTaskSortField = 'name' | 'project_name' | 'status' | 'priority' | 'end_date';

export interface MyTaskSort {
  field: MyTaskSortField;
  order: 'asc' | 'desc';
}

export const DEFAULT_SORT: MyTaskSort = { field: 'end_date', order: 'asc' };
export type DeadlineGroupId = HomeDayGroup | 'thisWeek' | 'nextWeek';

export interface MyTaskGroup {
  id: string;
  tasks: IMyTask[];
}

/** The order the server must send tasks in for each grouping, before the sort the user chose. */
const GROUPING_SORT: Record<Exclude<MyTaskGrouping, 'none'>, { sortField: string; sortOrder: 'asc' | 'desc' }> = {
  deadline: { sortField: 'end_date', sortOrder: 'asc' },
  project: { sortField: 'project_name', sortOrder: 'asc' },
  status: { sortField: 'status_category', sortOrder: 'desc' },
  priority: { sortField: 'priority', sortOrder: 'desc' },
};

/** What to ask the server to sort by: the groups first, then the user's choice inside them. */
export const getListSort = (grouping: MyTaskGrouping, { field, order }: MyTaskSort) =>
  grouping === 'none'
    ? { sortField: field, sortOrder: order }
    : { ...GROUPING_SORT[grouping], thenSortField: field, thenSortOrder: order };

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const SORT_KEYS: Record<MyTaskSortField, (task: IMyTask) => string | number | null> = {
  name: task => task.name ?? '',
  project_name: task => task.project_name ?? '',
  status: task => task.status_name ?? task.status ?? '',
  priority: task => task.priority_value ?? null,
  end_date: task => task.end_date?.slice(0, 10) ?? null,
};

/**
 * The tasks in the chosen order. The server already sends them so, except inside the deadline
 * groups, which hold several days each, and after a task has just been moved to another day.
 */
export const sortMyTasks = (tasks: IMyTask[], { field, order }: MyTaskSort): IMyTask[] => {
  const key = SORT_KEYS[field];
  const direction = order === 'asc' ? 1 : -1;
  return [...tasks].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    // Tasks without a value go last, whichever way the column is sorted.
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return direction * (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y)));
  });
};

const DEADLINE_ORDER: DeadlineGroupId[] = ['overdue', 'today', 'tomorrow', 'thisWeek', 'nextWeek', 'later', 'none'];

export const getDeadlineGroup = (date: string | null | undefined, now: Dayjs = dayjs()): DeadlineGroupId => {
  const group = getDayGroup(date, now);
  if (group !== 'later') return group;
  const day = dayjs(date, 'YYYY-MM-DD');
  const endOfWeek = now.endOf('week');
  if (!day.isAfter(endOfWeek, 'day')) return 'thisWeek';
  return day.isAfter(endOfWeek.add(1, 'week'), 'day') ? 'later' : 'nextWeek';
};

/** The deadline a task gets when it is added to a group; null for groups that don't stand for a day. */
export const getGroupStart = (id: DeadlineGroupId, now: Dayjs = dayjs()): Dayjs | null => {
  const today = now.startOf('day');
  switch (id) {
    case 'today':
      return today;
    case 'tomorrow':
      return today.add(1, 'day');
    case 'thisWeek':
      return today.add(2, 'day');
    case 'nextWeek':
      return now.endOf('week').add(1, 'day').startOf('day');
    default:
      return null;
  }
};

const getGroupId = (task: IMyTask, grouping: Exclude<MyTaskGrouping, 'none'>, now: Dayjs): string => {
  switch (grouping) {
    case 'project':
      return task.project_id ?? '';
    case 'status':
      return task.status_category?.is_doing ? 'doing' : 'todo';
    case 'priority':
      return task.priority_id ?? '';
    case 'deadline':
      return getDeadlineGroup(task.end_date, now);
  }
};

/** Puts tasks under headings. Groups keep the server's order, except deadlines, which have their own. */
export const groupMyTasks = (
  tasks: IMyTask[],
  grouping: Exclude<MyTaskGrouping, 'none'>,
  now: Dayjs = dayjs()
): MyTaskGroup[] => {
  const groups = new Map<string, IMyTask[]>();
  for (const task of tasks) {
    const id = getGroupId(task, grouping, now);
    const group = groups.get(id);
    if (group) group.push(task);
    else groups.set(id, [task]);
  }
  const result = Array.from(groups, ([id, grouped]) => ({ id, tasks: grouped }));
  if (grouping !== 'deadline') return result;
  const position = (group: MyTaskGroup) => DEADLINE_ORDER.indexOf(group.id as DeadlineGroupId);
  return result.sort((a, b) => position(a) - position(b));
};
