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

import { useGetClientsLookupQuery } from '@/api/projects/projects.v1.api.service';

import { NONE_FILTER_VALUE, ProjectFilterOptions, toFilterOptions } from './project-list.constants';

/**
 * Loads every lookup the project list's filter chips need and shapes them
 * into option lists (keyed by request param).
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
export const useProjectListFilterOptions = (): ProjectFilterOptions => {
  const dispatch = useAppDispatch();
  const { t } = useTranslation('all-project-list');

  const projectStatuses = useAppSelector(state => state.projectStatusesReducer.projectStatuses);
  const projectCategories = useAppSelector(
    state => state.projectCategoriesReducer.projectCategories
  );
  const projectHealths = useAppSelector(state => state.projectHealthReducer.projectHealths);
  const priorities = useAppSelector(state => state.projectPriorityReducer.priorities);
  const { data: clientsData } = useGetClientsLookupQuery();

  useEffect(() => {
    const requests = [];
    if (projectStatuses.length === 0) requests.push(dispatch(fetchProjectStatuses()));
    if (projectCategories.length === 0) requests.push(dispatch(fetchProjectCategories()));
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

  return useMemo(() => {
    const typeOption = (definition: ProjectTypeDefinition, value: string, text: string) => ({
      value,
      text,
      label: createElement(ProjectTypeLabel, { definition, t, label: text }),
    });
    return {
      project_types: [
        typeOption(
          getProjectTypeDefinition('software') as ProjectTypeDefinition,
          'software',
          t('projectTypeSoftware', { defaultValue: 'Software Project' })
        ),
        typeOption(
          getProjectTypeDefinition('general') as ProjectTypeDefinition,
          'general',
          t('projectTypeGeneral', { defaultValue: 'General Project' })
        ),
        ...REAL_ESTATE_PROJECT_TYPE_DEFINITIONS.map(definition => ({
          value: definition.value,
          text: t(definition.labelKey, { defaultValue: definition.defaultLabel }),
          label: createElement(ProjectTypeLabel, { definition, t }),
        })),
      ],
      statuses: projectStatuses.map(status => ({
        value: status.id || '',
        text: status.name || '',
        label: createElement(ProjectStatusLabel, {
          name: status.name,
          fallbackColor: status.color_code,
        }),
      })),
      priorities: [
        { value: NONE_FILTER_VALUE, text: t('filter.noPriority') },
        ...toFilterOptions(priorities),
      ],
      categories: toFilterOptions(projectCategories),
      clients: toFilterOptions(clientsData?.body || []),
    };
  }, [t, projectStatuses, priorities, projectCategories, clientsData]);
};
