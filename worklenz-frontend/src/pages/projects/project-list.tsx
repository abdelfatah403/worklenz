import { PROJECTS_CHANGED_EVENT } from '@/features/clipboard/CopyProjectModal';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useMediaQuery } from 'react-responsive';
import debounce from 'lodash-es/debounce';
import { LayoutTemplate, Plus } from 'lucide-react';

import { Button, Card, Empty, Table } from '@/shared/antd-imports';
import type { SorterResult } from 'antd/es/table/interface';

import ProjectGroupList from '@/components/project-list/project-group/project-group-list';
import { ProjectSettingsModal } from '@/components/projects/project-settings-modal/ProjectSettingsModal';
import CreateProjectButton from '@/components/projects/project-create-button/project-create-button';

import {
  projectsApi,
  useGetProjectsQuery,
  useGetProjectsSummaryQuery,
} from '@/api/projects/projects.v1.api.service';
import { setGroupBy, setViewMode } from '@features/project/project-view-slice';
import { setProject, setProjectId } from '@/features/project/project.slice';
import {
  fetchGroupedProjects,
  setGroupedRequestParams,
  setRequestParams,
} from '@/features/projects/projectsSlice';

import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { useOrganizationPermission } from '@/hooks/useOrganizationPermission';
import { ORGANIZATION_PERMISSIONS } from '@/types/admin-center/permission-schemes.types';
import { useDocumentTitle } from '@/hooks/useDoumentTItle';
import { useLatestRef } from '@/hooks/useLatestRef';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';

import {
  DEFAULT_PAGE_SIZE,
  FILTER_INDEX_KEY,
  PROJECT_SORT_FIELD,
  PROJECT_SORT_ORDER,
} from '@/shared/constants';
import {
  evt_projects_page_visit,
  evt_projects_refresh_click,
  evt_projects_search,
} from '@/shared/worklenz-analytics-events';
import { IProjectFilter, ProjectGroupBy, ProjectViewType } from '@/types/project/project.types';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';

import { ProjectFilterChips } from './projectList/ProjectFilterChips';
import { ProjectsPagination } from './projectList/ProjectsPagination';
import { ProjectsTableSkeleton } from './projectList/ProjectsTableSkeleton';
import { ProjectMobileList, ProjectMobileSkeleton } from './projectList/ProjectMobileList';
import { ProjectListToolbar } from './projectList/ProjectListToolbar';
import { useProjectListColumns } from './projectList/useProjectListColumns';
import { useProjectListFilterOptions } from './projectList/useProjectListFilterOptions';
import { useProjectListUrlSync } from './projectList/useProjectListUrlSync';
import {
  DEFAULT_GROUPED_PROJECT_SORT_FIELD,
  DEFAULT_GROUPED_PROJECT_SORT_ORDER,
  DEFAULT_PROJECT_SORT_FIELD,
  DEFAULT_PROJECT_SORT_ORDER,
  PROJECT_FILTER_SEGMENTS,
  PROJECT_FILTERS,
  ProjectFilterParam,
  SEARCH_DEBOUNCE_MS,
  buildProjectRoute,
  normalizeFilterParam,
} from './projectList/project-list.constants';
import './project-list.css';

const SurveyPromptModal = React.lazy(() =>
  import('@/components/survey/SurveyPromptModal').then(m => ({ default: m.SurveyPromptModal }))
);

// Fills the SimpleRailLayout pane's available height exactly (no viewport
// calc guessing) — the box takes its natural height, the card (flex: 1 in
// project-list.css) takes the rest, and only the card's own contents scroll.
const PAGE_STYLE: React.CSSProperties = {
  height: '100%',
  overflow: 'hidden',
  display: 'flex',
  flexDirection: 'column',
};
const GROUP_VIEW_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
};
// This wrapper is flex: 1 inside the card (see the JSX below), so its own
// flexed height is however much room is actually left after the filter box
// and the pagination footer — no viewport calc to drift out of sync. The table's
// scroll.y is measured off this wrapper's real rendered height (see the
// ResizeObserver effect below), rather than a hand-tuned calc(100vh - Npx).
const TABLE_WRAPPER_STYLE: React.CSSProperties = { flex: 1, minHeight: 0, overflow: 'hidden' };

const EMPTY_PROJECTS: IProjectViewModel[] = [];

const getRowKey = (record: IProjectViewModel) => record.id || '';
const noop = () => { };

const readFilterIndex = () => {
  const stored = Number(localStorage.getItem(FILTER_INDEX_KEY));
  return Number.isInteger(stored) && stored >= 0 && stored < PROJECT_FILTER_SEGMENTS.length
    ? stored
    : 0;
};

const ProjectList: React.FC = () => {
  useDocumentTitle('Projects');

  const { t } = useTranslation('all-project-list');
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const isOwnerOrAdmin = useAuthService().isOwnerOrAdmin();
  const { hasPermission: hasCreateProjectsPermission } = useOrganizationPermission(
    ORGANIZATION_PERMISSIONS.CREATE_PROJECTS
  );
  const canCreateFromTemplates = isOwnerOrAdmin || hasCreateProjectsPermission;
  const { trackMixpanelEvent } = useMixpanelTracking();

  // Narrow selectors: the page re-renders for the slices it actually reads,
  // not for every unrelated write to `projectsReducer`.
  const viewMode = useAppSelector(state => state.projectViewReducer.mode);
  const groupBy = useAppSelector(state => state.projectViewReducer.groupBy);
  const requestParams = useAppSelector(state => state.projectsReducer.requestParams);
  const groupedRequestParams = useAppSelector(state => state.projectsReducer.groupedRequestParams);
  const groupedProjects = useAppSelector(state => state.projectsReducer.groupedProjects);
  const projectListFields = useAppSelector(state => state.projectListFieldsReducer.fields);

  const [searchValue, setSearchValue] = useState('');
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const isListView = viewMode === ProjectViewType.LIST;
  /** Phones get cards instead of the wide table. */
  const isPhone = useMediaQuery({ maxWidth: 640 });

  const {
    data: projectsData,
    currentData: currentProjectsData,
    isLoading: loadingProjects,
    isFetching: isFetchingProjects,
    refetch: refetchProjects,
    error: projectsError,
  } = useGetProjectsQuery(requestParams, {
    refetchOnMountOrArgChange: 30,
    refetchOnFocus: false,
    refetchOnReconnect: true,
    skip: !isListView,
  });

  // Latest-value refs so every handler below can stay referentially stable —
  // otherwise each keystroke or page change would hand new callbacks to the
  // memoized toolbar and to <Table>, re-rendering both.
  const viewModeRef = useLatestRef(viewMode);
  const groupByRef = useLatestRef(groupBy);
  const requestParamsRef = useLatestRef(requestParams);
  const groupedRequestParamsRef = useLatestRef(groupedRequestParams);
  const groupedProjectsLoadingRef = useLatestRef(groupedProjects.loading);

  const buildGroupedParams = useCallback(
    (overrides: Partial<typeof groupedRequestParams> = {}) => {
      const current = groupedRequestParamsRef.current;
      return {
        ...current,
        ...overrides,
        groupBy:
          overrides.groupBy || current.groupBy || groupByRef.current || ProjectGroupBy.MANAGER,
      };
    },
    [groupedRequestParamsRef, groupByRef]
  );

  // A project was copied or moved to another category (Copy project / Cut + Paste): reload both list modes.
  useEffect(() => {
    const reload = () => {
      void refetchProjects();
      dispatch(fetchGroupedProjects(buildGroupedParams({})));
    };
    window.addEventListener(PROJECTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(PROJECTS_CHANGED_EVENT, reload);
  }, [refetchProjects, dispatch, buildGroupedParams]);

  useProjectListUrlSync({
    viewMode,
    requestParams,
    groupedRequestParams,
    buildGroupedParams,
  });

  /* ---------------------------------------------------------------- search */

  const applySearch = useCallback(
    (searchTerm: string) => {
      setRefreshError(null);
      // Tracked once per debounced search, not per keystroke — the actual
      // request is already debounced, so the analytics event should follow it.
      trackMixpanelEvent(evt_projects_search);
      if (viewModeRef.current === ProjectViewType.LIST) {
        dispatch(setRequestParams({ search: searchTerm, index: 1 }));
        return;
      }
      const groupedParams = buildGroupedParams({ search: searchTerm, index: 1 });
      dispatch(setGroupedRequestParams(groupedParams));
      dispatch(fetchGroupedProjects(groupedParams));
    },
    [dispatch, buildGroupedParams, trackMixpanelEvent, viewModeRef]
  );

  const applySearchRef = useLatestRef(applySearch);
  const debouncedSearch = useMemo(
    () => debounce((term: string) => applySearchRef.current(term), SEARCH_DEBOUNCE_MS),
    [applySearchRef]
  );
  useEffect(() => () => debouncedSearch.cancel(), [debouncedSearch]);

  const handleSearchChange = useCallback(
    (value: string) => {
      setSearchValue(value);
      debouncedSearch(value);
    },
    [debouncedSearch]
  );

  // Mirror externally-applied searches (URL hydration, view switches) into the input.
  const activeSearch = isListView ? requestParams.search : groupedRequestParams.search;
  useEffect(() => {
    const next = activeSearch || '';
    setSearchValue(previous => (previous === next ? previous : next));
  }, [activeSearch]);

  /* ------------------------------------------------------------ table data */

  const tableDataSource = projectsData?.body?.data || EMPTY_PROJECTS;

  // Group pagination is over groups, not projects, so `data` only ever holds
  // the current page of groups — summing `project_count` across it would
  // undercount as soon as there's more than one page. `total_projects` is
  // computed server-side from the same filtered set, independent of paging.
  const projectCount = isListView
    ? projectsData?.body?.total || 0
    : groupedProjects.data?.total_projects || 0;

  const transformedGroupedProjects = useMemo(
    () =>
      groupedProjects.data?.data?.map(group => ({
        groupKey: group.group_key,
        groupName: group.group_name,
        groupColor: group.group_color,
        projects: group.projects,
        count: group.project_count,
        totalProgress: 0,
        totalTasks: 0,
      })) || [],
    [groupedProjects.data?.data]
  );

  const isRefreshing = isListView ? isFetchingProjects : groupedProjects.loading;

  const errorMessage =
    refreshError ??
    (projectsError
      ? t('errors.loadFailed', { defaultValue: 'Failed to load projects. Please try again.' })
      : null);

  /* -------------------------------------------------------------- columns */

  const filterOptions = useProjectListFilterOptions();

  const tableColumns = useProjectListColumns({
    sortField: requestParams.field,
    sortOrder: requestParams.order,
    fields: projectListFields,
    navigate,
    isOwnerOrAdmin,
  });

  // The chips show what is applied right now (the list's or the group view's params).
  const activeParams = isListView ? requestParams : groupedRequestParams;
  const filterChipValues = useMemo(
    () =>
      PROJECT_FILTERS.reduce(
        (acc, { param }) => {
          acc[param] = normalizeFilterParam(activeParams[param]).split(' ').filter(Boolean);
          return acc;
        },
        {} as Record<ProjectFilterParam, string[]>
      ),
    [activeParams]
  );

  const { data: summaryData } = useGetProjectsSummaryQuery(undefined, {
    refetchOnMountOrArgChange: 30,
  });
  const summary = summaryData?.body;

  /* ------------------------------------------------------------- handlers */

  const setSortingValues = useCallback((field: string, order: string) => {
    localStorage.setItem(PROJECT_SORT_FIELD, field);
    localStorage.setItem(PROJECT_SORT_ORDER, order);
  }, []);

  // Sorting comes from the column headers; filters from the chips above the
  // table, and pagination from the footer (handleListPageChange below).
  const handleTableChange = useCallback(
    (
      _pagination: unknown,
      _filters: unknown,
      sorter: SorterResult<IProjectViewModel> | SorterResult<IProjectViewModel>[]
    ) => {
      const current = requestParamsRef.current;
      const updates: Partial<typeof current> = {};

      const newOrder = Array.isArray(sorter) ? sorter[0].order : sorter.order;
      // `field` (the column's `dataIndex`, e.g. 'name', 'priority_name') is what
      // request params and the backend use. `columnKey` is the column's `key`,
      // which is a ProjectListFieldKey enum member ('NAME', 'PRIORITY', ...) —
      // comparing against that instead made every pagination click on a freshly
      // loaded table look like a sort change (enum key vs. lowercase default
      // field mismatch), resetting `index` back to 1 on the first click.
      const newField = (Array.isArray(sorter) ? sorter[0].field : sorter.field) as string;

      // '' is the sentinel for "no active sort".
      const isSortCleared = !newOrder && !!current.order;
      const isSortChanged =
        !!newOrder && !!newField && (newOrder !== current.order || newField !== current.field);

      if (isSortCleared) {
        updates.order = '';
        updates.field = '';
        updates.index = 1;
        setSortingValues('', '');
      } else if (isSortChanged) {
        updates.order = newOrder as string;
        updates.field = newField;
        updates.index = 1;
        setSortingValues(newField, newOrder as string);
      } else {
        return;
      }

      dispatch(setRequestParams(updates));
      dispatch(setGroupedRequestParams(buildGroupedParams(updates)));
    },
    [dispatch, setSortingValues, buildGroupedParams, requestParamsRef]
  );

  /** Applies a change to both list modes, refetching the group view when it is showing. */
  const applyParams = useCallback(
    (updates: Partial<typeof requestParamsRef.current>) => {
      setRefreshError(null);
      dispatch(setRequestParams(updates));
      const groupedParams = buildGroupedParams(updates);
      dispatch(setGroupedRequestParams(groupedParams));
      if (viewModeRef.current === ProjectViewType.GROUP && groupByRef.current) {
        dispatch(fetchGroupedProjects(groupedParams));
      }
    },
    [dispatch, buildGroupedParams, viewModeRef, groupByRef]
  );

  const handleFilterChange = useCallback(
    (param: ProjectFilterParam, ids: string[]) => {
      const filter = PROJECT_FILTERS.find(item => item.param === param);
      if (filter) dispatch(filter.setFiltered(ids));
      // A narrower result set can drop the page the user is on.
      applyParams({ [param]: ids.length ? ids.join(' ') : null, index: 1 });
    },
    [dispatch, applyParams]
  );

  const handleListPageChange = useCallback(
    (page: number, pageSize: number) => {
      dispatch(setRequestParams({ index: page, size: pageSize }));
    },
    [dispatch]
  );

  const handleGroupedPageChange = useCallback(
    (page: number, pageSize: number) => {
      const updatedParams = buildGroupedParams({ index: page, size: pageSize });
      dispatch(setGroupedRequestParams(updatedParams));
      dispatch(fetchGroupedProjects(updatedParams));
    },
    [dispatch, buildGroupedParams]
  );

  const handleClearFilters = useCallback(() => {
    const clearedParams: Partial<typeof requestParamsRef.current> = { index: 1 };
    for (const { param, setFiltered } of PROJECT_FILTERS) {
      clearedParams[param] = null;
      dispatch(setFiltered([]));
    }
    applyParams(clearedParams);
  }, [dispatch, applyParams]);

  const handleFilterSegmentChange = useCallback(
    (value: IProjectFilter) => {
      const filterIndex = PROJECT_FILTER_SEGMENTS.indexOf(value);
      localStorage.setItem(FILTER_INDEX_KEY, filterIndex.toString());

      const updates = { filter: filterIndex, index: 1 };
      dispatch(setRequestParams(updates));
      const groupedParams = buildGroupedParams(updates);
      dispatch(setGroupedRequestParams(groupedParams));
      if (viewModeRef.current === ProjectViewType.GROUP && groupByRef.current) {
        dispatch(fetchGroupedProjects(groupedParams));
      }
    },
    [dispatch, buildGroupedParams, viewModeRef, groupByRef]
  );

  const handleViewModeChange = useCallback(
    (value: ProjectViewType) => {
      dispatch(setViewMode(value));
      if (value !== ProjectViewType.GROUP) return;

      const current = requestParamsRef.current;
      const groupedParams = buildGroupedParams({
        groupBy: groupByRef.current || ProjectGroupBy.MANAGER,
        field: DEFAULT_GROUPED_PROJECT_SORT_FIELD,
        order: DEFAULT_GROUPED_PROJECT_SORT_ORDER,
        search: current.search,
        filter: current.filter,
        statuses: current.statuses,
        categories: current.categories,
        priorities: current.priorities,
        clients: current.clients,
        project_types: current.project_types,
      });
      dispatch(setGroupedRequestParams(groupedParams));
      dispatch(fetchGroupedProjects(groupedParams));
    },
    [dispatch, buildGroupedParams, requestParamsRef, groupByRef]
  );

  const handleGroupByChange = useCallback(
    (value: ProjectGroupBy) => {
      dispatch(setGroupBy(value));
      const isPriority = value === ProjectGroupBy.PRIORITY;
      const groupedParams = buildGroupedParams({
        groupBy: value,
        field: isPriority ? DEFAULT_GROUPED_PROJECT_SORT_FIELD : DEFAULT_PROJECT_SORT_FIELD,
        order: isPriority ? DEFAULT_GROUPED_PROJECT_SORT_ORDER : DEFAULT_PROJECT_SORT_ORDER,
        index: 1,
      });
      dispatch(setGroupedRequestParams(groupedParams));
      dispatch(fetchGroupedProjects(groupedParams));
    },
    [dispatch, buildGroupedParams]
  );

  const handleRefresh = useCallback(async () => {
    trackMixpanelEvent(evt_projects_refresh_click);
    setRefreshError(null);
    try {
      if (viewModeRef.current === ProjectViewType.LIST) {
        await refetchProjects();
      } else if (groupByRef.current) {
        await dispatch(fetchGroupedProjects(groupedRequestParamsRef.current)).unwrap();
      }
    } catch {
      setRefreshError(
        t('errors.refreshFailed', { defaultValue: 'Failed to refresh projects. Please try again.' })
      );
    }
  }, [
    trackMixpanelEvent,
    refetchProjects,
    dispatch,
    t,
    viewModeRef,
    groupByRef,
    groupedRequestParamsRef,
  ]);

  const navigateToProject = useCallback(
    (
      projectId: string | undefined,
      defaultView: string | undefined,
      projectType?: IProjectViewModel['project_type']
    ) => {
      if (projectId) navigate(buildProjectRoute(projectId, defaultView, projectType));
    },
    [navigate]
  );

  // Warm the project view chunk on first hover only — the dynamic import is
  // cached, but re-entering it on every mouseenter is pointless work.
  const hasPrefetchedProjectView = useRef(false);
  const projectMetadataPrefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefetchProjectView = useCallback(
    (projectId?: string) => {
      if (!hasPrefetchedProjectView.current) {
        hasPrefetchedProjectView.current = true;
        import('@/pages/projects/projectView/project-view').catch(() => {});
      }

      if (projectMetadataPrefetchTimer.current) {
        clearTimeout(projectMetadataPrefetchTimer.current);
      }
      if (projectId) {
        projectMetadataPrefetchTimer.current = setTimeout(() => {
          dispatch(projectsApi.util.prefetch('getProject', projectId, { ifOlderThan: 5 }));
        }, 150);
      }
    },
    [dispatch]
  );

  useEffect(
    () => () => {
      if (projectMetadataPrefetchTimer.current) {
        clearTimeout(projectMetadataPrefetchTimer.current);
      }
    },
    []
  );

  const handleRow = useCallback(
    (record: IProjectViewModel) => ({
      onClick: () =>
        navigateToProject(record.id, record.team_member_default_view, record.project_type),
      onMouseEnter: () => prefetchProjectView(record.id),
    }),
    [navigateToProject, prefetchProjectView]
  );

  // antd's scroll.y needs a concrete pixel height, not a percentage — '100%'
  // doesn't reliably resolve through antd Table's own internal wrapper divs,
  // which silently drops the max-height and makes the body un-scrollable
  // (renders every row instead). Measure the flex-bounded wrapper itself
  // (TABLE_WRAPPER_STYLE below) and subtract the actual rendered thead
  // height, so this adapts to sidebar collapse/resize with no magic numbers.
  const tableWrapperRef = useRef<HTMLDivElement>(null);
  const [tableBodyHeight, setTableBodyHeight] = useState<number | undefined>(undefined);

  useEffect(() => {
    const wrapperEl = tableWrapperRef.current;
    if (!wrapperEl || !isListView) return;

    const measure = () => {
      const headEl = wrapperEl.querySelector<HTMLElement>('.ant-table-thead');
      const headerHeight = headEl?.getBoundingClientRect().height ?? 0;
      const available = wrapperEl.clientHeight - headerHeight;
      setTableBodyHeight(available > 0 ? available : undefined);
    };

    const observer = new ResizeObserver(measure);
    observer.observe(wrapperEl);
    measure();

    return () => observer.disconnect();
  }, [isListView, tableColumns]);

  const handleDrawerClose = useCallback(() => {
    dispatch(setProject({} as IProjectViewModel));
    dispatch(setProjectId(null));
  }, [dispatch]);

  /* -------------------------------------------------------------- effects */

  useEffect(() => {
    trackMixpanelEvent(evt_projects_page_visit);
  }, [trackMixpanelEvent]);

  // Seed the persisted "All / Favorites / Archived" segment, and give the
  // grouped params their initial shape, once per mount.
  useEffect(() => {
    const filterIndex = readFilterIndex();
    if (requestParamsRef.current.filter !== filterIndex) {
      dispatch(setRequestParams({ filter: filterIndex }));
    }
    if (!groupedRequestParamsRef.current.groupBy) {
      const initialGroupBy = groupByRef.current || ProjectGroupBy.MANAGER;
      const isPriority = initialGroupBy === ProjectGroupBy.PRIORITY;
      dispatch(
        setGroupedRequestParams({
          filter: filterIndex,
          index: 1,
          size: DEFAULT_PAGE_SIZE,
          search: '',
          groupBy: initialGroupBy,
          statuses: null,
          categories: null,
          priorities: null,
          clients: null,
          project_types: null,
          field: isPriority ? DEFAULT_GROUPED_PROJECT_SORT_FIELD : DEFAULT_PROJECT_SORT_FIELD,
          order: isPriority ? DEFAULT_GROUPED_PROJECT_SORT_ORDER : DEFAULT_PROJECT_SORT_ORDER,
        })
      );
    }
  }, [dispatch, requestParamsRef, groupedRequestParamsRef, groupByRef]);

  // Group view owns its own fetching (it is not an RTK Query endpoint), so
  // re-fetch whenever the grouping changes or the cache is empty.
  useEffect(() => {
    if (viewMode !== ProjectViewType.GROUP || !groupBy) return;
    if (groupedRequestParams.groupBy !== groupBy) {
      const isPriority = groupBy === ProjectGroupBy.PRIORITY;
      const updatedParams = buildGroupedParams({
        groupBy,
        index: groupedRequestParams.index || 1,
        size: groupedRequestParams.size || DEFAULT_PAGE_SIZE,
        field:
          groupedRequestParams.field ||
          (isPriority ? DEFAULT_GROUPED_PROJECT_SORT_FIELD : DEFAULT_PROJECT_SORT_FIELD),
        order:
          groupedRequestParams.order ||
          (isPriority ? DEFAULT_GROUPED_PROJECT_SORT_ORDER : DEFAULT_PROJECT_SORT_ORDER),
      });
      dispatch(setGroupedRequestParams(updatedParams));
      dispatch(fetchGroupedProjects(updatedParams));
      // `groupedRequestParams` changing above re-runs this effect; without the
      // `loading` check that second pass would find `data` still null (the
      // fetch above hasn't resolved yet) and issue a duplicate request. Read
      // via ref rather than as a dependency — reacting to `loading` here would
      // re-fire this branch on every failed fetch, retrying forever.
    } else if (!groupedProjects.data && !groupedProjectsLoadingRef.current) {
      dispatch(fetchGroupedProjects(groupedRequestParams));
    }
  }, [
    dispatch,
    viewMode,
    groupBy,
    groupedRequestParams,
    groupedProjects.data,
    groupedProjectsLoadingRef,
    buildGroupedParams,
  ]);

  /* --------------------------------------------------------------- render */

  const projectRangeSummary = useCallback(
    (from: number, to: number, total: number) =>
      t('paginationRange', { from, to, total, defaultValue: '{{from}}–{{to}} of {{total}} projects' }),
    [t]
  );
  const paginationLabels = useMemo(
    () => ({
      navigation: t('common:paginationNavigation'),
      previous: t('common:previousPage'),
      next: t('common:nextPage'),
      page: (page: number) => t('pageNumber', { page, defaultValue: 'Page {{page}}' }),
    }),
    [t]
  );

  const groupedPaginationSummary = useCallback(
    (range: string, total: number) => {
      const label =
        groupBy === ProjectGroupBy.CATEGORY
          ? t('groupBy.categories', { defaultValue: 'categories' })
          : groupBy === ProjectGroupBy.PRIORITY
            ? t('groupBy.priorities', { defaultValue: 'priorities' })
            : groupBy === ProjectGroupBy.CLIENT
              ? t('groupBy.clients', { defaultValue: 'clients' })
              : groupBy === ProjectGroupBy.MANAGER
                ? t('groupBy.managers', { defaultValue: 'project managers' })
                : groupBy === ProjectGroupBy.STATUS
                  ? t('groupBy.statuses', { defaultValue: 'statuses' })
                : t('groups', { defaultValue: 'groups' });
      return `${range} of ${total} ${label}`;
    },
    [groupBy, t]
  );

  // Skeleton rows on the first load and whenever the results change (filter, search, page);
  // a plain refresh of the same results keeps the rows and just dims them.
  const showTableSkeleton = loadingProjects || (isFetchingProjects && !currentProjectsData);
  const skeletonColumns = useMemo(
    () =>
      tableColumns.map(column => ({
        key: String(column.key),
        title: typeof column.title === 'function' ? null : column.title,
        width: column.width,
      })),
    [tableColumns]
  );

  const tableLocale = useMemo(
    () => ({
      emptyText: errorMessage ? (
        <Empty
          description={
            <div>
              <p>{errorMessage}</p>
              <Button type="primary" onClick={handleRefresh} loading={isRefreshing}>
                {t('retry', { defaultValue: 'Retry' })}
              </Button>
            </div>
          }
        />
      ) : (
        <Empty description={t('noProjects', { defaultValue: 'No Projects' })} />
      ),
    }),
    [errorMessage, handleRefresh, isRefreshing, t]
  );

  const hasGroups = (groupedProjects.data?.data?.length ?? 0) > 0;

  return (
    <div
      style={PAGE_STYLE}
      className={`projects-page${isPhone ? ' projects-page--phone' : ''}`}
    >
      <div className="projects-page-head">
        <h1>{t('projects', { defaultValue: 'Projects' })}</h1>
        {summary && <span className="projects-page-head__count">{summary.all}</span>}
        <span className="projects-page-head__spacer" />
        {isOwnerOrAdmin && (
          <Button
            className="projects-page-head__button"
            icon={<LayoutTemplate size={15} aria-hidden />}
            onClick={() => navigate('/worklenz/projects/templates')}
          >
            {t('fromTemplate', { defaultValue: 'From template' })}
          </Button>
        )}
        {(isOwnerOrAdmin || canCreateFromTemplates) && (
          <CreateProjectButton
            className="projects-page-head__create"
            icon={<Plus size={16} aria-hidden />}
            label={t('newProject', { defaultValue: 'New project' })}
          />
        )}
      </div>

      <ProjectListToolbar
        filterSegment={PROJECT_FILTER_SEGMENTS[requestParams.filter] ?? PROJECT_FILTER_SEGMENTS[0]}
        viewMode={viewMode}
        groupBy={groupBy}
        searchValue={searchValue}
        summary={summary}
        isRefreshing={isRefreshing}
        onRefresh={handleRefresh}
        filters={
          <ProjectFilterChips
            options={filterOptions}
            values={filterChipValues}
            onChange={handleFilterChange}
            onClearAll={handleClearFilters}
          />
        }
        onFilterSegmentChange={handleFilterSegmentChange}
        onViewModeChange={handleViewModeChange}
        onGroupByChange={handleGroupByChange}
        onSearchChange={handleSearchChange}
      />

      <Card
        className={`project-card${isListView ? '' : ' project-card--group'}`}
      >
        {isListView ? (
          <>
            <div
              ref={tableWrapperRef}
              style={TABLE_WRAPPER_STYLE}
              className={`project-table-wrap${showTableSkeleton ? ' project-table-skeleton-wrap' : ''}`}
            >
              {isPhone ? (
                showTableSkeleton ? (
                  <ProjectMobileSkeleton label={t('loadingProjects', { defaultValue: 'Loading projects' })} />
                ) : (
                  <ProjectMobileList
                    projects={tableDataSource}
                    isOwnerOrAdmin={isOwnerOrAdmin}
                    onOpen={project =>
                      navigateToProject(project.id, project.team_member_default_view, project.project_type)
                    }
                    empty={tableLocale.emptyText}
                  />
                )
              ) : showTableSkeleton ? (
                <ProjectsTableSkeleton
                  columns={skeletonColumns}
                  label={t('loadingProjects', { defaultValue: 'Loading projects' })}
                />
              ) : (
              <Table<IProjectViewModel>
                className={isFetchingProjects ? 'is-refreshing' : undefined}
                columns={tableColumns}
                dataSource={tableDataSource}
                rowKey={getRowKey}
                loading={false}
                size="small"
                showSorterTooltip={false}
                onChange={handleTableChange}
                pagination={false}
                locale={tableLocale}
                scroll={{ x: 'max-content', y: tableBodyHeight }}
                sticky
                onRow={handleRow}
              />
              )}
            </div>
            <ProjectsPagination
              page={requestParams.index}
              pageSize={requestParams.size}
              total={projectsData?.body?.total || 0}
              onChange={handleListPageChange}
              summary={projectRangeSummary}
              labels={paginationLabels}
            />
          </>
        ) : (
          <div style={GROUP_VIEW_STYLE}>
            {/* Scrollable groups list — scrollbar sits flush at the card border like List view */}
            <div className="project-group-scroll-container">
              <ProjectGroupList
                groups={transformedGroupedProjects}
                navigate={navigate}
                onProjectSelect={navigateToProject}
                onArchive={noop}
                isOwnerOrAdmin={isOwnerOrAdmin}
                loading={groupedProjects.loading}
              />
            </div>
            {!groupedProjects.loading && hasGroups && (
              <ProjectsPagination
                page={groupedRequestParams.index}
                pageSize={groupedRequestParams.size}
                total={groupedProjects.data?.total_groups || 0}
                onChange={handleGroupedPageChange}
                summary={(from, to, total) => groupedPaginationSummary(`${from}–${to}`, total)}
                labels={paginationLabels}
              />
            )}
          </div>
        )}
      </Card>

      {createPortal(
        <ProjectSettingsModal onClose={handleDrawerClose} />,
        document.body,
        'project-settings-modal'
      )}
      {createPortal(<SurveyPromptModal />, document.body, 'project-survey-modal')}
    </div>
  );
};

export default ProjectList;
