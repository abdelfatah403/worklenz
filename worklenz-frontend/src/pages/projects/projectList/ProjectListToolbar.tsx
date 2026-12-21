import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AppstoreOutlined,
  ConfigProvider,
  Flex,
  Input,
  SearchOutlined,
  Select,
  theme,
  Tooltip,
  UnorderedListOutlined,
} from '@/shared/antd-imports';
import { RotateCw } from 'lucide-react';
import { ProjectListFieldsDropdown } from '@/components/project-list/project-list-fields-dropdown/project-list-fields-dropdown';
import PillToggle from '@/pages/home/PillToggle';
import { IProjectFilter, ProjectGroupBy, ProjectViewType } from '@/types/project/project.types';
import type { IProjectsSummary } from '@/types/project/projectsViewModel.types';

import { MAX_SEARCH_LENGTH, PROJECT_FILTER_SEGMENTS } from './project-list.constants';

// wrap (not horizontal scroll) so every control stays reachable on narrow
// viewports instead of being hidden off-screen behind a scrollbar.
const TOOLBAR_STYLE: React.CSSProperties = { rowGap: 8, width: '100%' };
const SPACER_STYLE: React.CSSProperties = { flex: 1 };
/** Counts on the All / Favorites / Archived tabs. */
const SEGMENT_COUNT_KEYS: Record<IProjectFilter, keyof IProjectsSummary> = {
  [IProjectFilter.All]: 'all',
  [IProjectFilter.Favourites]: 'favorites',
  [IProjectFilter.Archived]: 'archived',
};
const GROUP_BY_SELECT_STYLE: React.CSSProperties = { width: 150, flexShrink: 0 };
const COMPACT_SELECT_THEME = {
  components: { Select: { controlHeight: 30, fontSize: 12, borderRadius: 7 } },
};

interface ProjectListToolbarProps {
  filterSegment: IProjectFilter;
  viewMode: ProjectViewType;
  groupBy: ProjectGroupBy;
  searchValue: string;
  /** Counts for the All / Favorites / Archived tabs. */
  summary?: IProjectsSummary;
  isRefreshing: boolean;
  onRefresh: () => void;
  /** The filter chips, shown after the tabs. */
  filters?: React.ReactNode;
  onFilterSegmentChange: (value: IProjectFilter) => void;
  onViewModeChange: (value: ProjectViewType) => void;
  onGroupByChange: (value: ProjectGroupBy) => void;
  onSearchChange: (value: string) => void;
}

const ProjectListToolbarComponent: React.FC<ProjectListToolbarProps> = ({
  filterSegment,
  viewMode,
  groupBy,
  searchValue,
  summary,
  isRefreshing,
  onRefresh,
  filters,
  onFilterSegmentChange,
  onViewModeChange,
  onGroupByChange,
  onSearchChange,
}) => {
  const { t } = useTranslation('all-project-list');
  const { token } = theme.useToken();

  const segmentOptions = useMemo(
    () =>
      PROJECT_FILTER_SEGMENTS.map(filter => ({
        value: filter,
        // `filter` itself (e.g. "All"/"Favorites"/"Archived") is already sentence
        // case, so use it as the fallback if the translation lookup ever misses
        // — avoids rendering the lowercase lookup key ("all"/"favorites"/…).
        label: (
          <span className="project-segment-label">
            {t(filter.toLowerCase(), { defaultValue: filter })}
            {summary && <span className="project-segment-count">{summary[SEGMENT_COUNT_KEYS[filter]]}</span>}
          </span>
        ),
      })),
    [t, summary]
  );

  const viewToggleOptions = useMemo(
    () => [
      {
        value: ProjectViewType.LIST,
        label: (
          <Tooltip title={t('listView', { defaultValue: 'List View' })}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <UnorderedListOutlined />
              <span>{t('list', { defaultValue: 'List' })}</span>
            </div>
          </Tooltip>
        ),
      },
      {
        value: ProjectViewType.GROUP,
        label: (
          <Tooltip title={t('groupView', { defaultValue: 'Group View' })}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AppstoreOutlined />
              <span>{t('group', { defaultValue: 'Group' })}</span>
            </div>
          </Tooltip>
        ),
      },
    ],
    [t]
  );

  const groupByOptions = useMemo(
    () => [
      {
        value: ProjectGroupBy.PRIORITY,
        label: t('groupBy.priority', { defaultValue: 'Priority' }),
      },
      {
        value: ProjectGroupBy.CATEGORY,
        label: t('groupBy.category', { defaultValue: 'Category' }),
      },
      { value: ProjectGroupBy.CLIENT, label: t('groupBy.client', { defaultValue: 'Client' }) },
      {
        value: ProjectGroupBy.MANAGER,
        label: t('groupBy.manager', { defaultValue: 'Project Manager' }),
      },
      { value: ProjectGroupBy.STATUS, label: t('groupBy.status', { defaultValue: 'Status' }) },
    ],
    [t]
  );

  return (
    <Flex gap={8} align="center" wrap="wrap" style={TOOLBAR_STYLE} className="project-list-toolbar">
      <PillToggle<IProjectFilter>
        className="projects-seg"
        value={filterSegment}
        options={segmentOptions}
        onChange={onFilterSegmentChange}
      />

      {filters && (
        <>
          <span className="project-list-toolbar__divider" aria-hidden />
          {filters}
        </>
      )}

      <span style={SPACER_STYLE} className="project-list-toolbar__spacer" />

      <Input
        prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
        placeholder={t('placeholder', { defaultValue: 'Search by project name' })}
        type="text"
        value={searchValue}
        // Native truncation instead of silently rejecting the whole change —
        // rejecting gave no feedback at all: a paste past the cap looked like
        // a broken keyboard rather than a length limit.
        maxLength={MAX_SEARCH_LENGTH}
        onChange={event => onSearchChange(event.target.value)}
        aria-label={t('searchProjects', { defaultValue: 'Search by project name' })}
        allowClear
        className="project-list-search"
        onClear={() => onSearchChange('')}
      />

      <PillToggle<ProjectViewType>
        className="projects-seg"
        value={viewMode}
        options={viewToggleOptions}
        onChange={onViewModeChange}
      />

      {viewMode === ProjectViewType.GROUP && (
        <ConfigProvider theme={COMPACT_SELECT_THEME}>
          <Select
            value={groupBy}
            onChange={onGroupByChange}
            options={groupByOptions}
            style={GROUP_BY_SELECT_STYLE}
          />
        </ConfigProvider>
      )}

      <ProjectListFieldsDropdown />

      <Tooltip title={t('refreshProjects', { defaultValue: 'Refresh projects' })}>
        <button
          type="button"
          className="project-list-icon-button"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label={t('refreshProjects', { defaultValue: 'Refresh projects' })}
        >
          <RotateCw size={15} className={isRefreshing ? 'is-spinning' : undefined} aria-hidden />
        </button>
      </Tooltip>
    </Flex>
  );
};

export const ProjectListToolbar = React.memo(ProjectListToolbarComponent);
ProjectListToolbar.displayName = 'ProjectListToolbar';
