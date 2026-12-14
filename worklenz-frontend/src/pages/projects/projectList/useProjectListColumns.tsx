import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { NavigateFunction } from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';

import { ActionButtons } from '@/components/project-list/project-list-table/project-list-actions/project-list-actions';
import { ProjectRateCell } from '@/components/project-list/project-list-table/project-list-favorite/project-rate-cell';
import { ProgressListProgress } from '@/components/project-list/project-list-table/project-list-progress/progress-list-progress';
import { ProjectListUpdatedAt } from '@/components/project-list/project-list-table/project-list-updated-at/project-list-updated';
import { ProjectNameCell } from '@/components/project-list/project-list-table/project-name/project-name-cell';
import { ProjectAreaOwnersCell } from '@/components/project-list/project-list-table/project-list-phase-owners/project-area-owners-cell';
import { ProjectPhaseOwnersCell } from '@/components/project-list/project-list-table/project-list-phase-owners/project-phase-owners-cell';
import { ProjectManagerCell } from '@/components/project-list/project-list-table/project-list-manager/project-manager-cell';
import { ProjectStatusLabel } from '@/components/project-status/project-status-label';
import { ProjectTypeCell } from '@/components/project-list/project-list-table/project-list-type/project-type-cell';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';
import { ProjectListField, ProjectListFieldKey } from '@/types/project-list-field.types';
import { simpleDateFormat } from '@/utils/simpleDateFormat';

import { ProjectPriorityCell } from './ProjectPriorityCell';
import {
  ALWAYS_VISIBLE_COLUMN_KEYS,
  ColumnFilterOptions,
  ColumnFilterValues,
  DEFAULT_PROJECT_SORT_ORDER,
} from './project-list.constants';
import { getAddonSlotItems } from '@/addons/addon-slots';

interface UseProjectListColumnsArgs {
  filterOptions: ColumnFilterOptions;
  filterValues: ColumnFilterValues;
  fields: ProjectListField[];
  navigate: NavigateFunction;
  isOwnerOrAdmin: boolean;
}

/**
 * Builds the project table's columns.
 *
 * Split into two memos on purpose: the (expensive) column definitions are only
 * rebuilt when something they actually render changes, while toggling column
 * visibility just re-filters the existing array.
 */
export const useProjectListColumns = ({
  filterOptions,
  filterValues,
  fields,
  navigate,
  isOwnerOrAdmin,
}: UseProjectListColumnsArgs): ColumnsType<IProjectViewModel> => {
  const { t } = useTranslation('all-project-list');
  const dispatch = useAppDispatch();
  // Subscribed once per table rather than once per priority cell.
  const isDarkMode = useAppSelector(state => state.themeReducer.mode === 'dark');

  const allColumns = useMemo<ColumnsType<IProjectViewModel>>(
    () => [
      {
        title: '',
        dataIndex: 'favorite',
        key: ProjectListFieldKey.FAVORITE,
        width: 56,
        align: 'center',
        render: (_: string, record: IProjectViewModel) => <ProjectRateCell t={t} record={record} />,
      },
      {
        title: t('name'),
        dataIndex: 'name',
        key: ProjectListFieldKey.NAME,
        width: 280,
        sorter: true,
        defaultSortOrder: DEFAULT_PROJECT_SORT_ORDER,
        render: (_: string, record: IProjectViewModel) => (
          <ProjectNameCell navigate={navigate} t={t} record={record} />
        ),
      },
      {
        title: t('projectType', { defaultValue: 'Project Type' }),
        dataIndex: 'project_type',
        key: ProjectListFieldKey.PROJECT_TYPE,
        width: 160,
        sorter: true,
        filters: filterOptions[ProjectListFieldKey.PROJECT_TYPE],
        filteredValue: filterValues[ProjectListFieldKey.PROJECT_TYPE],
        filterMultiple: true,
        render: (_: string, record: IProjectViewModel) => (
          <ProjectTypeCell t={t} record={record} />
        ),
      },
      {
        title: t('priority', { defaultValue: 'Priority' }),
        dataIndex: 'priority_name',
        key: ProjectListFieldKey.PRIORITY,
        filters: filterOptions[ProjectListFieldKey.PRIORITY],
        filteredValue: filterValues[ProjectListFieldKey.PRIORITY],
        filterMultiple: true,
        sorter: true,
        render: (_: string, record: IProjectViewModel) => (
          <ProjectPriorityCell record={record} isDarkMode={isDarkMode} />
        ),
      },
      {
        title: t('status'),
        dataIndex: 'status',
        key: ProjectListFieldKey.STATUS,
        filters: filterOptions[ProjectListFieldKey.STATUS],
        filteredValue: filterValues[ProjectListFieldKey.STATUS],
        filterMultiple: true,
        sorter: true,
        render: (_: string, record: IProjectViewModel) => (
          <ProjectStatusLabel name={record.status} fallbackColor={record.status_color} />
        ),
      },
      {
        title: t('tasksProgress'),
        dataIndex: 'tasksProgress',
        key: ProjectListFieldKey.TASKS_PROGRESS,
        render: (_: string, record: IProjectViewModel) => <ProgressListProgress record={record} />,
      },
      {
        title: t('projectManager', { defaultValue: 'Project Manager' }),
        // `dataIndex` is what the table reports as the sort field, and the
        // backend maps `project_manager_name` to the PM's display name.
        dataIndex: 'project_manager_name',
        key: ProjectListFieldKey.PROJECT_MANAGER,
        sorter: true,
        render: (_: string, record: IProjectViewModel) => (
          <ProjectManagerCell record={record} isDarkMode={isDarkMode} />
        ),
      },
      {
        title: t('phaseOwners', { defaultValue: 'Phase owners' }),
        dataIndex: 'phase_owners',
        key: ProjectListFieldKey.PHASE_OWNERS,
        width: 140,
        render: (_: unknown, record: IProjectViewModel) => (
          <ProjectPhaseOwnersCell owners={record.phase_owners} t={t} isDarkMode={isDarkMode} />
        ),
      },
      {
        title: t('exteriorOwner', { defaultValue: 'Exterior owner' }),
        dataIndex: 'phase_owners',
        key: ProjectListFieldKey.EXTERIOR_OWNER,
        width: 170,
        render: (_: unknown, record: IProjectViewModel) => (
          <ProjectAreaOwnersCell
            owners={record.phase_owners}
            area="exterior"
            t={t}
            isDarkMode={isDarkMode}
          />
        ),
      },
      {
        title: t('interiorOwner', { defaultValue: 'Interior owner' }),
        dataIndex: 'phase_owners',
        key: ProjectListFieldKey.INTERIOR_OWNER,
        width: 170,
        render: (_: unknown, record: IProjectViewModel) => (
          <ProjectAreaOwnersCell
            owners={record.phase_owners}
            area="interior"
            t={t}
            isDarkMode={isDarkMode}
          />
        ),
      },
      {
        title: t('updated_at', { defaultValue: 'Last Updated' }),
        dataIndex: 'updated_at',
        key: ProjectListFieldKey.UPDATED_AT,
        sorter: true,
        render: (_: string, record: IProjectViewModel) => <ProjectListUpdatedAt record={record} />,
      },
      {
        title: t('endDate', { defaultValue: 'Project End Date' }),
        dataIndex: 'end_date',
        key: ProjectListFieldKey.END_DATE,
        sorter: true,
        render: (_: string, record: IProjectViewModel) => (
          <span>{record.end_date ? simpleDateFormat(record.end_date) : '-'}</span>
        ),
      },
      ...getAddonSlotItems('projectListColumns').map(item => {
        const ColumnComponent = item.component;
        return {
          title: item.labelKey
            ? t(item.labelKey, { defaultValue: item.defaultLabel || item.key })
            : (item.defaultLabel || item.key),
          dataIndex: item.dataIndex || item.key,
          key: item.key,
          width: item.width,
          align: item.align,
          sorter: item.sorter,
          render: ColumnComponent
            ? (_: unknown, record: IProjectViewModel) => <ColumnComponent record={record} />
            : undefined,
        };
      }),
      {
        title: '',
        key: 'actions',
        dataIndex: '',
        width: 132,
        align: 'center',
        render: (record: IProjectViewModel) => (
          <ActionButtons
            t={t}
            record={record}
            dispatch={dispatch}
            isOwnerOrAdmin={isOwnerOrAdmin}
          />
        ),
      },
    ],
    [t, filterOptions, filterValues, isDarkMode, navigate, dispatch, isOwnerOrAdmin]
  );

  return useMemo(() => {
    // Map lookup instead of a `.find` per column — and an unknown key stays
    // visible, matching how the field slice treats columns it hasn't seen yet.
    const visibilityByKey = new Map(fields.map(field => [field.key, field.visible]));
    return allColumns.filter(column => {
      const key = column.key as string;
      return ALWAYS_VISIBLE_COLUMN_KEYS.has(key) || (visibilityByKey.get(key) ?? true);
    });
  }, [allColumns, fields]);
};
