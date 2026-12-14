import { createElement, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { fetchProjectCategories } from '@/features/projects/lookups/projectCategories/projectCategoriesSlice';
import { fetchProjectHealth } from '@/features/projects/lookups/projectHealth/projectHealthSlice';
import { fetchProjectStatuses } from '@/features/projects/lookups/projectStatuses/projectStatusesSlice';
import { fetchProjectPriorities } from '@/features/projects/priority/projectPrioritySlice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { ProjectStatusLabel } from '@/components/project-status/project-status-label';
import { ProjectTypeLabel } from '@/components/project-type/project-type-label';
import {
  getProjectTypeDefinition,
  REAL_ESTATE_PROJECT_TYPE_DEFINITIONS,
  type ProjectTypeDefinition,
} from '@/lib/project/project-types';
import { ProjectListFieldKey } from '@/types/project-list-field.types';

import { ColumnFilterOptions, NONE_FILTER_VALUE, toColumnFilterItems } from './project-list.constants';

/**
 * Loads every lookup the project list's column filters need and shapes them
 * into antd `ColumnFilterItem` lists.
 *
 * Statuses and priorities are cached in Redux and only fetched when empty, so
 * revisiting the page costs nothing. Categories are still warmed here because
 * other project surfaces (e.g. group-by Category) read them from the store.
 *
 * A "No <field>" sentinel item is prepended to the Priority dropdown so users
 * can filter for projects that have no value assigned. The
 * sentinel value (`NONE_FILTER_VALUE`) is recognised by the backend and converted
 * to an `IS NULL` SQL clause rather than being used as a real UUID.
 */
export const useProjectListFilterOptions = (): ColumnFilterOptions => {
  const dispatch = useAppDispatch();
  const { t } = useTranslation('all-project-list');

  const projectStatuses = useAppSelector(state => state.projectStatusesReducer.projectStatuses);
  const projectCategories = useAppSelector(
    state => state.projectCategoriesReducer.projectCategories
  );
  const projectHealths = useAppSelector(state => state.projectHealthReducer.projectHealths);
  const priorities = useAppSelector(state => state.projectPriorityReducer.priorities);

  useEffect(() => {
    const requests = [];
    if (projectStatuses.length === 0) requests.push(dispatch(fetchProjectStatuses()));
    if (projectCategories.length === 0) requests.push(dispatch(fetchProjectCategories()));
    // Not a filter itself, but other project surfaces read it straight from the
    // store and rely on the list page having warmed it.
    if (projectHealths.length === 0) requests.push(dispatch(fetchProjectHealth()));
    if (priorities.length === 0) requests.push(dispatch(fetchProjectPriorities()));
    if (requests.length > 0) void Promise.allSettled(requests);
  }, [
    dispatch,
    projectStatuses.length,
    projectCategories.length,
    projectHealths.length,
    priorities.length,
  ]);

  return useMemo(
    () => ({
      [ProjectListFieldKey.PROJECT_TYPE]: [
        {
          text: createElement(ProjectTypeLabel, {
            definition: getProjectTypeDefinition('software') as ProjectTypeDefinition,
            t,
            label: t('projectTypeSoftware', { defaultValue: 'Software Project' }),
          }),
          value: 'software',
        },
        {
          text: createElement(ProjectTypeLabel, {
            definition: getProjectTypeDefinition('general') as ProjectTypeDefinition,
            t,
            label: t('projectTypeGeneral', { defaultValue: 'General Project' }),
          }),
          value: 'general',
        },
        ...REAL_ESTATE_PROJECT_TYPE_DEFINITIONS.map(definition => ({
          text: createElement(ProjectTypeLabel, { definition, t }),
          value: definition.value,
        })),
      ],
      [ProjectListFieldKey.STATUS]: projectStatuses.map(status => ({
        text: createElement(ProjectStatusLabel, {
          name: status.name,
          fallbackColor: status.color_code,
        }),
        value: status.id || '',
      })),
      [ProjectListFieldKey.PRIORITY]: [
        { text: t('filter.noPriority'), value: NONE_FILTER_VALUE },
        ...toColumnFilterItems(priorities),
      ],
    }),
    // t is stable across renders (react-i18next guarantee) so it is safe to
    // include it without causing extra memos to fire.
    [t, projectStatuses, priorities]
  );
};
