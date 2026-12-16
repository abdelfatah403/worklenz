import type { MyTasksViewId } from '@/types/home/home-page.types';
import { DEFAULT_SORT, type MyTaskGrouping, type MyTaskSort, type MyTaskSortField } from './myTaskGroups';

/** What My Tasks keeps between visits, in this browser, for each user. The search is not kept. */
export interface MyTasksSettings {
  view: MyTasksViewId;
  grouping: MyTaskGrouping;
  sort: MyTaskSort;
  filters: { statuses: string[]; priorityIds: string[]; projectIds: string[]; assigneeIds: string[] };
  /** Groups the user folded (true) or opened (false), by `grouping:id`. */
  folded: Record<string, boolean>;
}

export const DEFAULT_SETTINGS: MyTasksSettings = {
  view: 'all',
  grouping: 'none',
  sort: DEFAULT_SORT,
  filters: { statuses: [], priorityIds: [], projectIds: [], assigneeIds: [] },
  folded: {},
};

const VIEWS: MyTasksViewId[] = ['all', 'assigned_to_me', 'assigned_by_me', 'unassigned'];
const GROUPINGS: MyTaskGrouping[] = ['none', 'deadline', 'project', 'status', 'priority'];
const SORT_FIELDS: MyTaskSortField[] = ['name', 'project_name', 'status', 'priority', 'end_date'];
/** Enough folded groups for every project someone works on, without the list growing forever. */
const MAX_FOLDED = 200;

const keyFor = (userId: string) => `worklenz.myTasks:${userId}`;

const oneOf = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** Whatever was stored, as settings: anything unknown or broken falls back to the default. */
export const sanitizeSettings = (stored: unknown): MyTasksSettings => {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, any>;
  const filters = (raw.filters && typeof raw.filters === 'object' ? raw.filters : {}) as Record<string, unknown>;
  const folded = Object.entries(raw.folded && typeof raw.folded === 'object' ? raw.folded : {})
    .filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')
    .slice(-MAX_FOLDED);
  return {
    view: oneOf(raw.view, VIEWS, DEFAULT_SETTINGS.view),
    grouping: oneOf(raw.grouping, GROUPINGS, DEFAULT_SETTINGS.grouping),
    sort: {
      field: oneOf(raw.sort?.field, SORT_FIELDS, DEFAULT_SORT.field),
      order: raw.sort?.order === 'desc' ? 'desc' : 'asc',
    },
    filters: {
      statuses: strings(filters.statuses),
      priorityIds: strings(filters.priorityIds),
      projectIds: strings(filters.projectIds),
      assigneeIds: strings(filters.assigneeIds),
    },
    folded: Object.fromEntries(folded),
  };
};

export const loadSettings = (userId: string | undefined): MyTasksSettings => {
  if (!userId) return DEFAULT_SETTINGS;
  try {
    const stored = localStorage.getItem(keyFor(userId));
    return stored ? sanitizeSettings(JSON.parse(stored)) : DEFAULT_SETTINGS;
  } catch {
    // Storage blocked, or what is in it is broken.
    return DEFAULT_SETTINGS;
  }
};

export const saveSettings = (userId: string | undefined, settings: MyTasksSettings): void => {
  if (!userId) return;
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the page simply starts afresh next time.
  }
};

/** Only big groups start folded, and never the first: there is always something to see. */
const FOLD_FROM = 25;

export const isGroupFolded = (folded: Record<string, boolean>, key: string, size: number, isFirst: boolean) =>
  folded[key] ?? (!isFirst && size >= FOLD_FROM);
