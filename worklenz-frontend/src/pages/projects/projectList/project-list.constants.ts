import type { PayloadAction } from '@reduxjs/toolkit';

import type { ReactNode } from 'react';
import {
  setFilteredCategories,
  setFilteredClients,
  setFilteredPriorities,
  setFilteredProjectTypes,
  setFilteredStatuses,
} from '@/features/projects/projectsSlice';
import { IProjectFilter } from '@/types/project/project.types';
import { ProjectListField, ProjectListFieldKey } from '@/types/project-list-field.types';
import type { ProjectType } from '@/types/project/projectViewModel.types';
import { getProjectDefaultTab } from '@/lib/project/software-project';

export const SEARCH_DEBOUNCE_MS = 500;
export const MAX_SEARCH_LENGTH = 100;

export const DEFAULT_PROJECT_SORT_FIELD = 'name';
export const DEFAULT_PROJECT_SORT_ORDER = 'ascend';
export const DEFAULT_GROUPED_PROJECT_SORT_FIELD = 'priority';
export const DEFAULT_GROUPED_PROJECT_SORT_ORDER = 'descend';

export const SEARCH_QUERY_PARAM = 'search';
export const PAGE_QUERY_PARAM = 'page';
export const SIZE_QUERY_PARAM = 'size';

/** "All" / "Favorites" / "Archived" — the index doubles as the `filter` request param. */
export const PROJECT_FILTER_SEGMENTS = Object.values(IProjectFilter);

/** Columns that are never hidden by the field-visibility dropdown. */
export const ALWAYS_VISIBLE_COLUMN_KEYS: ReadonlySet<string> = new Set([
  ProjectListFieldKey.NAME,
  'actions',
]);

/**
 * Whether a column is currently rendered, per the field-visibility dropdown.
 *
 * antd only reports filter state for columns it actually rendered — a hidden
 * column's key is simply absent from the `filters` object `Table#onChange`
 * receives, indistinguishable from "the user cleared this filter". Callers
 * that would otherwise treat a missing key as "cleared" must check this first,
 * or hiding a filtered column silently drops that filter on the next table
 * interaction.
 */
export const isColumnVisible = (fields: readonly ProjectListField[], key: string): boolean => {
  if (ALWAYS_VISIBLE_COLUMN_KEYS.has(key)) return true;
  return fields.find(field => field.key === key)?.visible ?? true;
};

/** Request params driven by a column filter dropdown. */
export type ProjectFilterParam =
  | 'statuses'
  | 'priorities'
  | 'project_types'
  | 'categories'
  | 'clients';

/**
 * The filter chips above the projects table, in order. Each maps a request
 * param to the Redux list that keeps the chosen ids across a remount.
 */
export const PROJECT_FILTERS = [
  { param: 'statuses', labelKey: 'status', defaultLabel: 'Status', setFiltered: setFilteredStatuses },
  {
    param: 'project_types',
    labelKey: 'projectType',
    defaultLabel: 'Project type',
    setFiltered: setFilteredProjectTypes,
  },
  { param: 'priorities', labelKey: 'priority', defaultLabel: 'Priority', setFiltered: setFilteredPriorities },
  { param: 'categories', labelKey: 'category', defaultLabel: 'Category', setFiltered: setFilteredCategories },
  { param: 'clients', labelKey: 'client', defaultLabel: 'Client', setFiltered: setFilteredClients },
] as const satisfies ReadonlyArray<{
  param: ProjectFilterParam;
  labelKey: string;
  defaultLabel: string;
  setFiltered: (ids: string[]) => PayloadAction<string[]>;
}>;

/** One choice in a filter chip's menu: `label` is what the menu shows, `text` what the chip shows. */
export interface ProjectFilterOption {
  value: string;
  text: string;
  label?: ReactNode;
}

export type ProjectFilterOptions = Record<ProjectFilterParam, ProjectFilterOption[]>;

export const NONE_FILTER_VALUE = 'none';

export const toFilterOptions = (
  items: readonly { id?: string; name?: string }[]
): ProjectFilterOption[] => items.map(item => ({ text: item.name || '', value: item.id || '' }));

export const normalizeFilterParam = (value: string | null | undefined): string =>
  value ? value.split(' ').filter(Boolean).sort().join(' ') : '';

export const parsePositiveIntegerParam = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
};

export const buildProjectRoute = (
  projectId: string,
  defaultView: string | undefined,
  projectType?: ProjectType
): string => {
  const tab = getProjectDefaultTab(defaultView, projectType);
  return `/worklenz/projects/${projectId}?tab=${tab}&pinned_tab=${tab}`;
};
