import React, { useMemo, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Table,
  Empty,
  Typography,
  Tooltip,
  Space,
  theme,
  Popconfirm,
} from '@/shared/antd-imports';

import {
  ProjectOutlined,
} from '@/shared/antd-imports';

import { ProjectGroupListProps } from '@/types/project/project.types';
import ProjectClipboardActions, { PasteProjectHere } from '@/features/clipboard/ProjectClipboardActions';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';
import { ProjectAreaOwnersCell } from '@/components/project-list/project-list-table/project-list-phase-owners/project-area-owners-cell';
import { ProjectPhaseOwnersCell } from '@/components/project-list/project-list-table/project-list-phase-owners/project-phase-owners-cell';
import { projectsApi } from '@/api/projects/projects.v1.api.service';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { themeWiseColor } from '@/utils/themeWiseColor';

import {
  fetchProjectData,
  setProjectId,
  setProjectData,
} from '@/features/project/project-drawer.slice';
import { openProjectSettingsModal } from '@/features/project/project-settings-modal.slice';

import {
  toggleArchiveProject,
  toggleArchiveProjectForAll,
  fetchGroupedProjects,
} from '@/features/projects/projectsSlice';

import { useAuthService } from '@/hooks/useAuth';
import { isTeamLeadRole } from '@/types/roles/role.types';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';

import {
  evt_projects_settings_click,
  evt_projects_archive,
  evt_projects_archive_all,
} from '@/shared/worklenz-analytics-events';

import logger from '@/utils/errorLogger';
import { simpleDateFormat } from '@/utils/simpleDateFormat';
import { ProjectRateCell } from '@/components/project-list/project-list-table/project-list-favorite/project-rate-cell';
import { ProjectManagerCell } from '@/components/project-list/project-list-table/project-list-manager/project-manager-cell';
import { Archive, ChevronDown, ChevronRight, Settings } from 'lucide-react';
import { getProjectStatusDotColor } from '@/lib/project/project-statuses';
import { projectSortIcon } from '@/components/project-list/project-sort-icon';
import { ProjectsTableSkeleton } from '@/pages/projects/projectList/ProjectsTableSkeleton';
import { ProjectMobileList, ProjectMobileSkeleton } from '@/pages/projects/projectList/ProjectMobileList';
import { useMediaQuery } from 'react-responsive';
import { ProjectStatusPill } from '@/components/project-status/project-status-pill';
import { ProjectNameTile } from '@/components/project-list/project-list-table/project-name/project-name-cell';
import { ProgressListProgress } from '@/components/project-list/project-list-table/project-list-progress/progress-list-progress';
import { ProjectPriorityCell } from '@/pages/projects/projectList/ProjectPriorityCell';
import { ProjectTypeCell } from '@/components/project-list/project-list-table/project-list-type/project-type-cell';
import { ProjectListUpdatedAt } from '@/components/project-list/project-list-table/project-list-updated-at/project-list-updated';

const { Text } = Typography;

// ── Presence-aware comparator for the Project Manager column.
//
// Requirement: projects that HAVE a project manager must always appear
// above projects that don't — in BOTH ascending and descending order.
// Only the alphabetical ordering *within* the "has a value" group (and
// within the "no value" group) should flip with direction.
//
// AntD's default column `sorter` return value gets auto-negated whenever
// the user switches to descending, so a plain comparator function can
// never keep the "has value" group pinned in place across both directions
// — the presence check would flip right along with the alphabetical part.
// To avoid that, these columns use `sorter: true` (no auto comparator) and
// we sort the data ourselves in `getSortedProjects` based on tracked sort
// state, applying direction only to the alphabetical part.
const compareProjectManagerPresenceTop = (
  a: IProjectViewModel,
  b: IProjectViewModel,
  order?: 'ascend' | 'descend'
): number => {
  const aVal = a.project_manager?.name?.trim();
  const bVal = b.project_manager?.name?.trim();
  const aHas = !!aVal;
  const bHas = !!bVal;

  // Presence always wins, regardless of direction.
  if (aHas !== bHas) return aHas ? -1 : 1;
  // Neither has a project manager -> equal
  if (!aHas && !bHas) return 0;

  const cmp = aVal!.localeCompare(bVal!);
  return order === 'descend' ? -cmp : cmp;
};

/** How many of a group's projects are in each status, most common first (at most three). */
const groupStatusCounts = (projects: IProjectViewModel[]) => {
  const counts = new Map<string, { name: string; color: string; count: number }>();
  for (const project of projects) {
    const name = project.status?.trim();
    if (!name) continue;
    const entry = counts.get(name) ?? {
      name,
      color: getProjectStatusDotColor(name, project.status_color) || '#8a94a3',
      count: 0,
    };
    entry.count += 1;
    counts.set(name, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 3);
};

const PERSON_COLORS = ['#0ea5e9', '#ef4444', '#8b5cf6', '#10b981', '#f59e0b', '#e86a92', '#3b82f6', '#14b8a6'];

/**
 * The group's round mark: people and clients get a color of their own from their name
 * (the server gives them all the same grey); priorities and categories keep theirs.
 */
const groupMarkColor = (name: string | undefined, color: string | undefined, groupBy: string | undefined) => {
  if (groupBy === 'manager' || groupBy === 'client') {
    const key = (name || '').trim();
    const hash = [...key].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return PERSON_COLORS[hash % PERSON_COLORS.length];
  }
  if (groupBy === 'status') return getProjectStatusDotColor(name, color) || '#8a94a3';
  return color || '#8a94a3';
};

/** Share of the group's tasks that are done, across its projects. */
const groupDonePercent = (projects: IProjectViewModel[]) => {
  let done = 0;
  let total = 0;
  for (const project of projects) {
    done += Number(project.completed_tasks_count) || 0;
    total += Number(project.all_tasks_count) || 0;
  }
  return total > 0 ? Math.round((done / total) * 100) : 0;
};

const ProjectGroupList: React.FC<ProjectGroupListProps> = ({
  groups = [],
  navigate,
  onProjectSelect,
  loading,
}) => {
  const { t } = useTranslation('all-project-list');
  const { groupedRequestParams } = useAppSelector(state => state.projectsReducer);
  const projectListFields = useAppSelector(state => state.projectListFieldsReducer.fields);
  const { token } = theme.useToken();
  /** Phones get cards instead of the wide table. */
  const isPhone = useMediaQuery({ maxWidth: 640 });
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const dispatch = useAppDispatch();
  const authService = useAuthService();
  const isOwnerOrAdmin = authService.isOwnerOrAdmin();
  const isTeamLead = isTeamLeadRole(authService.role ?? '');
  const canArchiveProjects = isOwnerOrAdmin || isTeamLead;
  const { trackMixpanelEvent } = useMixpanelTracking();

  // Track which groups the user collapsed. Default: every group is expanded.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  // Manual sort state per group table, used only for the PROJECT_MANAGER
  // column (see compareProjectManagerPresenceTop above for why it needs
  // controlled sorting instead of AntD's default).
  const [sortStates, setSortStates] = useState<
    Record<string, { columnKey?: string; order?: 'ascend' | 'descend' }>
  >({});

  const handleSortChange = useCallback((groupKey: string, sorterResult: any) => {
    setSortStates(prev => ({
      ...prev,
      [groupKey]: {
        columnKey: sorterResult?.columnKey as string | undefined,
        order: sorterResult?.order as 'ascend' | 'descend' | undefined,
      },
    }));
  }, []);

  // Applies manual sorting only when the active sorted column is
  // PROJECT_MANAGER. For every other column, AntD's own internal sorter (the
  // `sorter` function defined on that column) already handles it correctly,
  // so we just return the projects untouched and let the Table component sort.
  const getSortedProjects = useCallback(
    (
      projects: IProjectViewModel[],
      sortInfo?: { columnKey?: string; order?: 'ascend' | 'descend' }
    ) => {
      if (!sortInfo?.order || !sortInfo.columnKey) return projects;

      if (sortInfo.columnKey === 'PROJECT_MANAGER') {
        return [...projects].sort((a, b) => compareProjectManagerPresenceTop(a, b, sortInfo.order));
      }
      return projects;
    },
    []
  );

  const toggleGroup = useCallback((groupKey: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  }, []);

  const allKeys = useMemo(
    () => groups.map((g, i) => g?.groupKey || String(i)),
    [groups]
  );

  const allCollapsed = collapsedGroups.size === allKeys.length;

  const handleCollapseAll = useCallback(() => {
    setCollapsedGroups(new Set(allKeys));
  }, [allKeys]);

  const handleExpandAll = useCallback(() => {
    setCollapsedGroups(new Set());
  }, []);

  const getThemeAwareColor = (lightColor: string, darkColor: string) =>
    themeWiseColor(lightColor, darkColor, themeMode);

  const hasPrefetchedProjectView = React.useRef(false);
  const projectMetadataPrefetchTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleProjectHover = React.useCallback((projectId: string) => {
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
  }, [dispatch]);

  React.useEffect(
    () => () => {
      if (projectMetadataPrefetchTimer.current) {
        clearTimeout(projectMetadataPrefetchTimer.current);
      }
    },
    []
  );

  const handleSettingsClick = (e: React.MouseEvent, project: any) => {
    e.stopPropagation();
    if (!project?.id || project?.is_guest) return;  // ✅ Prevent opening settings for guests
    trackMixpanelEvent(evt_projects_settings_click);
    dispatch(setProjectId(project.id));
    dispatch(fetchProjectData(project.id))
      .unwrap()
      .then(projectData => {
        dispatch(
          setProjectData({
            ...projectData,
            priority_id: projectData.priority_id || project.priority_id,
            priority_name: projectData.priority_name || project.priority_name,
            priority_color: projectData.priority_color || project.priority_color,
            priority_color_dark: projectData.priority_color_dark || project.priority_color_dark,
          })
        );
        dispatch(openProjectSettingsModal());
      })
      .catch(() => {
        dispatch(setProjectData(project));
        dispatch(openProjectSettingsModal());
      });
  };

  const handleArchiveClick = async (projectId: string, canArchiveAll: boolean) => {
    try {
      if (canArchiveAll) {
        trackMixpanelEvent(evt_projects_archive_all);
        await dispatch(toggleArchiveProjectForAll(projectId)).unwrap();
      } else {
        trackMixpanelEvent(evt_projects_archive);
        await dispatch(toggleArchiveProject(projectId)).unwrap();
      }
      await dispatch(fetchGroupedProjects(groupedRequestParams)).unwrap();
    } catch (error) {
      logger.error('Failed to archive project:', error);
    }
  };

  // Helper to check if a field is visible
  const isFieldVisible = useCallback(
    (fieldKey: string) => {
      const field = projectListFields.find(f => f.key === fieldKey);
      return field?.visible ?? true;
    },
    [projectListFields]
  );

  // ✅ Column order: Favorite → Name → Project Type → Priority → Status → Tasks Progress → Project Manager → Last Updated → Actions
  // Sorting: each column below gets a `sorter`. Since every group renders its own
  // <Table> instance, AntD keeps sort state scoped to that instance automatically —
  // sorting one group's table does NOT affect sibling groups.
  const allTableColumns = useMemo(
    () => [
      // 1. Favorite
      {
        title: '',
        key: 'FAVORITE',
        width: 56,
        align: 'center' as const,
        render: (_: any, record: IProjectViewModel) => (
          <ProjectRateCell key={record.id} t={t as any} record={record} />
        ),
      },
      // 2. Name
      {
        title: t('name', { defaultValue: 'Name' }),
        dataIndex: 'name',
        key: 'NAME',
        width: 280,
        sorter: (a: IProjectViewModel, b: IProjectViewModel) =>
          (a.name || '').localeCompare(b.name || ''),
        showSorterTooltip: false,
        render: (text: string, record: IProjectViewModel) => (
          <div className="project-name-cell">
            <ProjectNameTile name={record.name} color={record.color_code} />
            <Tooltip title={text}>
              <span
                style={{
                  cursor: 'pointer',
                  display: 'block',
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {text}
              </span>
            </Tooltip>
          </div>
        ),
      },
      // 3. Project Type
      {
        title: t('projectType', { defaultValue: 'Project Type' }),
        dataIndex: 'project_type',
        key: 'PROJECT_TYPE',
        width: 160,
        sorter: (a: IProjectViewModel, b: IProjectViewModel) =>
          (a.project_type || 'general').localeCompare(b.project_type || 'general'),
        showSorterTooltip: false,
        render: (_: string, record: IProjectViewModel) => (
          <ProjectTypeCell t={t as any} record={record} />
        ),
      },
      // 4. Priority
      {
        title: t('priority', { defaultValue: 'Priority' }),
        dataIndex: 'priority_name',
        key: 'PRIORITY',
        sorter: (a: IProjectViewModel, b: IProjectViewModel) =>
          (a.priority_name || '').localeCompare(b.priority_name || ''),
        showSorterTooltip: false,
        render: (_: any, record: IProjectViewModel) => (
          <ProjectPriorityCell record={record} isDarkMode={themeMode === 'dark'} />
        ),
      },
      // 5. Status
      {
        title: t('status', { defaultValue: 'Status' }),
        dataIndex: 'status',
        key: 'STATUS',
        sorter: (a: IProjectViewModel, b: IProjectViewModel) =>
          (a.status || '').localeCompare(b.status || ''),
        showSorterTooltip: false,
        render: (_: string, record: IProjectViewModel) => (
          <ProjectStatusPill name={record.status} fallbackColor={record.status_color} />
        ),
      },
      // 6. Tasks Progress
      {
        title: t('tasksProgress', { defaultValue: 'Tasks Progress' }),
        key: 'TASKS_PROGRESS',
        sorter: (a: IProjectViewModel, b: IProjectViewModel) => {
          const pctA =
            (a as any).all_tasks_count > 0
              ? (a as any).completed_tasks_count / (a as any).all_tasks_count
              : 0;
          const pctB =
            (b as any).all_tasks_count > 0
              ? (b as any).completed_tasks_count / (b as any).all_tasks_count
              : 0;
          return pctA - pctB;
        },
        showSorterTooltip: false,
        render: (_: any, record: IProjectViewModel) => {
          const completed = (record as any)?.completed_tasks_count || 0;
          const total = (record as any)?.all_tasks_count || 0;
          const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
          return <ProgressListProgress record={{ ...record, progress: percent }} />;
        },
      },
      // 7. Project Manager
      // Projects with a project manager must always sort above projects
      // without one, in BOTH directions. AntD auto-negates a plain
      // comparator on descend, so this column uses `sorter: true` and the
      // sorting is done manually in getSortedProjects via
      // compareProjectManagerPresenceTop.
      {
        title: t('projectManager', { defaultValue: 'Project Manager' }),
        key: 'PROJECT_MANAGER',
        sorter: true,
        showSorterTooltip: false,
        render: (_: unknown, record: IProjectViewModel) => (
          <ProjectManagerCell record={record} isDarkMode={themeMode === 'dark'} />
        ),
      },
      // 7b. Phase owners
      {
        title: t('phaseOwners', { defaultValue: 'Phase owners' }),
        key: 'PHASE_OWNERS',
        width: 140,
        render: (_: unknown, record: IProjectViewModel) => (
          <ProjectPhaseOwnersCell
            owners={record.phase_owners}
            t={t}
            isDarkMode={themeMode === 'dark'}
          />
        ),
      },
      // 7c. Exterior / Interior owners: owners of the phases named "Exterior" / "Interior"
      {
        title: t('exteriorOwner', { defaultValue: 'Exterior owner' }),
        key: 'EXTERIOR_OWNER',
        width: 170,
        render: (_: unknown, record: IProjectViewModel) => (
          <ProjectAreaOwnersCell
            owners={record.phase_owners}
            area="exterior"
            t={t}
            isDarkMode={themeMode === 'dark'}
          />
        ),
      },
      {
        title: t('interiorOwner', { defaultValue: 'Interior owner' }),
        key: 'INTERIOR_OWNER',
        width: 170,
        render: (_: unknown, record: IProjectViewModel) => (
          <ProjectAreaOwnersCell
            owners={record.phase_owners}
            area="interior"
            t={t}
            isDarkMode={themeMode === 'dark'}
          />
        ),
      },
      // 8. Last Updated
      {
        title: t('updated_at', { defaultValue: 'Last Updated' }),
        dataIndex: 'updated_at',
        key: 'UPDATED_AT',
        width: 160,
        sorter: (a: IProjectViewModel, b: IProjectViewModel) =>
          new Date((a as any).updated_at).getTime() - new Date((b as any).updated_at).getTime(),
        showSorterTooltip: false,
        render: (_: any, record: IProjectViewModel) => <ProjectListUpdatedAt record={record} />,
      },
      // 9. End Date (hidden by default)
      {
        title: t('endDate', { defaultValue: 'Project End Date' }),
        dataIndex: 'end_date',
        key: 'END_DATE',
        sorter: (a: IProjectViewModel, b: IProjectViewModel) =>
          new Date((a as any).end_date).getTime() - new Date((b as any).end_date).getTime(),
        showSorterTooltip: false,
        render: (_: any, record: IProjectViewModel) => (
          <span>{record.end_date ? simpleDateFormat(record.end_date) : '-'}</span>
        ),
      },
      // 10. Actions
      {
        title: '',
        key: 'actions',
        width: 136,
        align: 'center' as const,
        render: (_: any, record: IProjectViewModel) => {
          const isGuest = record.is_guest === true;

          return (
            <Space size={4} onClick={(e: React.MouseEvent) => e.stopPropagation()}>
              <Tooltip
                title={
                  isGuest
                    ? t('settingsDisabledForGuest', { defaultValue: 'Project settings are not accessible for guest users' })
                    : t('setting', { defaultValue: 'Settings' })
                }
              >
                <button
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: isGuest ? 'not-allowed' : 'pointer',
                    padding: '2px 6px',
                    opacity: isGuest ? 0.5 : 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minWidth: '28px',
                    height: '28px',
                    fontSize: '14px'
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    !isGuest && handleSettingsClick(e, record);
                  }}
                  disabled={isGuest}
                  type="button"
                >
                  <Settings size={16} aria-hidden />
                </button>
              </Tooltip>
              <Tooltip
                title={
                  (record.permissions?.archive ?? canArchiveProjects)
                    ? record.archived
                      ? t('unarchive', { defaultValue: 'Unarchive' })
                      : t('archive', { defaultValue: 'Archive' })
                    : t('noPermission', { defaultValue: "You don't have permission to perform this action" })
                }
              >
                <button
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: (record.permissions?.archive ?? canArchiveProjects) ? 'pointer' : 'not-allowed',
                    opacity: (record.permissions?.archive ?? canArchiveProjects) ? 1 : 0.5,
                    padding: '2px 6px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minWidth: '28px',
                    height: '28px',
                    fontSize: '14px'
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    const canArchive = record.permissions?.archive ?? canArchiveProjects;
                    if (canArchive && record.id) {
                      handleArchiveClick(record.id, canArchive);
                    }
                  }}
                  disabled={!(record.permissions?.archive ?? canArchiveProjects)}
                  type="button"
                >
                  <Archive size={16} aria-hidden />
                </button>
              </Tooltip>
              <ProjectClipboardActions project={record} allowCut />
            </Space>
          );
        },
      },
    ],
    [token, t, themeMode, canArchiveProjects]
  );

  // Filter columns based on field visibility
  const tableColumns = useMemo(() => {
    return allTableColumns.filter(col => {
      const key = col.key as string;
      // Always show actions column
      if (key === 'actions') return true;
      // Always show name column
      if (key === 'NAME') return true;
      // Check visibility for other columns
      return isFieldVisible(key);
    }).map(col => (col.sorter ? { ...col, sortIcon: projectSortIcon } : col));
  }, [allTableColumns, isFieldVisible]);

  if (loading && isPhone) {
    return <ProjectMobileSkeleton label={t('loadingProjects', { defaultValue: 'Loading projects' })} />;
  }

  if (loading) {
    const skeletonColumns = tableColumns.map(col => ({
      key: String(col.key),
      title: typeof col.title === 'function' ? null : col.title,
      width: col.width as number | undefined,
    }));
    return (
      <div className="pp-skel-groups">
        {[3, 2].map((rows, index) => (
          <div key={index} className="pp-skel-group">
            <div className="pp-skel-group__head">
              <span className="pp-skel pp-skel--dot" />
              <span className="pp-skel pp-skel--bar" style={{ width: index ? 110 : 150, height: 12 }} />
            </div>
            <ProjectsTableSkeleton
              columns={skeletonColumns}
              rows={rows}
              label={t('loadingProjects', { defaultValue: 'Loading projects' })}
            />
          </div>
        ))}
      </div>
    );
  }

  if (!groups || groups.length === 0) {
    return (
      <div
        style={{
          padding: '60px 20px',
          textAlign: 'center',
          background: getThemeAwareColor(token.colorFillAlter, token.colorFillQuaternary),
          borderRadius: token.borderRadiusLG,
          border: `2px dashed ${token.colorBorderSecondary}`,
        }}
      >
        <Empty
          image={<ProjectOutlined style={{ fontSize: 48, color: token.colorTextTertiary }} />}
          description={<Text>{t('noProjects')}</Text>}
        />
      </div>
    );
  }

  return (
    <div>
      {/* ── "Grouped by …" and Expand / Collapse all ── */}
      <div className="project-groups-top">
        <span>
          {t('groupedBy', { defaultValue: 'Grouped by' })}{' '}
          <b>{t(`groupBy.${groupedRequestParams?.groupBy || 'manager'}`, { defaultValue: '' })}</b>
        </span>
        {groups.length > 1 && (
          <span className="project-groups-top__actions">
            <button type="button" onClick={handleExpandAll} disabled={collapsedGroups.size === 0}>
              {t('expandAll', { defaultValue: 'Expand All' })}
            </button>
            <button type="button" onClick={handleCollapseAll} disabled={allCollapsed}>
              {t('collapseAll', { defaultValue: 'Collapse All' })}
            </button>
          </span>
        )}
      </div>

      {groups.map((group, groupIndex) => {
        const groupKey = group?.groupKey || String(groupIndex);
        const rawProjects = group?.projects || [];
        const isCollapsed = collapsedGroups.has(groupKey);
        // Apply manual presence-aware sorting when PROJECT_MANAGER is the
        // active sorted column for this group's table; otherwise leave as-is
        // and let AntD's own column sorter (for other columns) handle it.
        const projects = getSortedProjects(rawProjects, sortStates[groupKey]);

        return (
          <section key={groupKey} className={`project-group-card${isCollapsed ? ' is-collapsed' : ''}`}>
            {/* ── Group header: name, count, status counts, tasks done, paste here ── */}
            <div
              className="project-group-card__head"
              role="button"
              tabIndex={0}
              aria-expanded={!isCollapsed}
              onClick={() => toggleGroup(groupKey)}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  toggleGroup(groupKey);
                }
              }}
            >
              <span className="project-group-card__chevron" aria-hidden>
                {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
              </span>
              <span
                className="project-group-card__mark"
                style={{ background: groupMarkColor(group?.groupName, group?.groupColor, groupedRequestParams?.groupBy) }}
                aria-hidden
              >
                {(group?.groupName || '?').trim().charAt(0).toUpperCase()}
              </span>
              <span className="project-group-card__name">
                {group?.groupName || t('unnamedGroup', { defaultValue: 'Unnamed Group' })}
              </span>
              <span className="project-group-card__count">
                {t('projectCount', {
                  count: projects.length,
                  defaultValue_one: '{{count}} project',
                  defaultValue_other: '{{count}} projects',
                  defaultValue: '{{count}} projects',
                })}
              </span>
              <span className="project-group-card__statuses">
                {/* Grouped by status, the counts would only repeat the group's own name */}
                {groupedRequestParams?.groupBy !== 'status' &&
                  groupStatusCounts(projects).map(({ name, color, count }) => (
                  <span
                    key={name}
                    className="project-group-card__status"
                    style={{ '--status-color': color } as React.CSSProperties}
                  >
                    {count} {name}
                  </span>
                  ))}
              </span>
              <span className="project-group-card__spacer" />
              <span className="project-group-card__done">
                <span className="project-group-card__done-track" aria-hidden>
                  <i style={{ width: `${groupDonePercent(projects)}%` }} />
                </span>
                {t('groupTasksDone', {
                  percent: groupDonePercent(projects),
                  defaultValue: '{{percent}}% of tasks done',
                })}
              </span>
              <span onClick={event => event.stopPropagation()} className="project-group-card__paste">
                <PasteProjectHere
                  groupKey={group?.groupKey}
                  groupName={group?.groupName || ''}
                  groupBy={groupedRequestParams?.groupBy}
                />
              </span>
            </div>

            {/* ── Collapsible table ── */}
            {!isCollapsed && isPhone && (
              <ProjectMobileList
                projects={projects}
                isOwnerOrAdmin={isOwnerOrAdmin}
                onOpen={record =>
                  onProjectSelect(
                    record?.id || '',
                    record.team_member_default_view || record.default_view,
                    record.project_type
                  )
                }
              />
            )}
            {!isCollapsed && !isPhone && (
              <Table
                columns={tableColumns}
                dataSource={projects.map((p: any) => ({ ...p, key: p?.id }))}
                rowKey="id"
                pagination={false}
                size="small"
                showSorterTooltip={false}
                onChange={(_pagination, _filters, sorter) => handleSortChange(groupKey, sorter)}
                onRow={record => ({
                  onClick: () =>
                    onProjectSelect(
                      record?.id || '',
                      record.team_member_default_view || record.default_view,
                      record.project_type
                    ),
                  style: { cursor: 'pointer' },
                  onMouseEnter: () => handleProjectHover(record?.id || ''),
                })}
              />
            )}

          </section>
        );
      })}
    </div>
  );
};

export default ProjectGroupList;
