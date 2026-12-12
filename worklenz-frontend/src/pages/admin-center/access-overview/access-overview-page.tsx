import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Flex,
  Input,
  Select,
  Table,
  TableProps,
  Tag,
  Tooltip,
  Typography,
} from '@/shared/antd-imports';
import { EditOutlined, EyeOutlined, PlusOutlined, SearchOutlined, SyncOutlined } from '@/shared/antd-imports';
import WorklenzPageHeader from '@/components/common/WorklenzPageHeader';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { accessOverviewApiService } from '@/api/admin-center/access-overview.api.service';
import {
  IAccessOverview,
  IAccessOverviewMember,
  IAccessOverviewProject,
  OverviewRole,
} from '@/types/admin-center/access-overview.types';
import { getUserSession } from '@/utils/session-helper';
import { startViewAs } from '@/utils/view-as';
import { formatDateTimeWithLocale } from '@/utils/format-date-time-with-locale';
import logger from '@/utils/errorLogger';
import { ACCESS_OVERVIEW_NAMESPACE, AccessLegend, AccessTypeBadge, LevelBadge } from './access-badges';
import { AccessEditDrawer, OverrideMarker } from './access-edit-drawer';
import { describeAccessKind } from './access-overview-text';
import {
  ACCESS_TYPE_OPTIONS,
  ALL_FILTER,
  DEFAULT_FILTERS,
  filterAccessOverviewMembers,
  IAccessOverviewFilters,
  ROLE_OPTIONS,
} from './access-overview-filters';

/**
 * Admin Center > Access Overview (Owner/Admin only, enforced by the server too): for every active
 * member of the team, what they can see in Worklenz, computed live by the server from the same
 * access rules the app enforces, with a "View as" button to browse read-only as that person.
 * Each project line can be edited (pencil) and each person can be given access to another project
 * ("+ Add project"): the Edit drawer sets an access override (visibility only, never assignments).
 */
const AccessOverviewPage: React.FC = () => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const [overview, setOverview] = useState<IAccessOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [filters, setFilters] = useState<IAccessOverviewFilters>(DEFAULT_FILTERS);
  const [startingMemberId, setStartingMemberId] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const requestId = useRef(0);
  const ownTeamMemberId = getUserSession()?.team_member_id;

  const load = useCallback(async () => {
    const current = ++requestId.current;
    setIsLoading(true);
    setHasError(false);
    try {
      const response = await accessOverviewApiService.getOverview();
      if (current !== requestId.current) return;
      if (response.done && response.body) setOverview(response.body);
      else setHasError(true);
    } catch (error) {
      if (current !== requestId.current) return;
      logger.error('Failed to load the access overview', error);
      setHasError(true);
    } finally {
      if (current === requestId.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleViewAs = useCallback(async (member: IAccessOverviewMember) => {
    setStartingMemberId(member.team_member_id);
    try {
      const started = await startViewAs(member.team_member_id);
      if (!started) setStartingMemberId(null);
    } catch (error) {
      logger.error('Failed to start View as', error);
      setStartingMemberId(null);
    }
  }, []);

  const handleEdit = useCallback((member: IAccessOverviewMember, projectId: string | null) => {
    setEditing({ member, projectId });
  }, []);

  const members = useMemo(
    () => filterAccessOverviewMembers(overview?.members ?? [], filters),
    [overview, filters]
  );

  const roleLabel = useCallback(
    (role: OverviewRole) => t(ROLE_LABELS[role].key, { defaultValue: ROLE_LABELS[role].defaultValue }),
    [t]
  );

  const columns: TableProps<IAccessOverviewMember>['columns'] = [
    {
      title: t('columnPerson', { defaultValue: 'Person' }),
      key: 'person',
      width: 240,
      render: (_, member) => (
        <Flex gap={8} align="center">
          <SingleAvatar
            avatarUrl={member.avatar_url ?? undefined}
            name={member.name ?? undefined}
            email={member.email ?? undefined}
          />
          <Flex vertical style={{ minWidth: 0 }}>
            <Typography.Text strong ellipsis>
              {member.name || member.email}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>
              {member.email}
            </Typography.Text>
          </Flex>
        </Flex>
      ),
    },
    {
      title: t('columnRole', { defaultValue: 'Workspace role' }),
      key: 'role',
      width: 150,
      render: (_, member) => (
        <Flex vertical gap={4} align="flex-start">
          <Tag style={{ marginInlineEnd: 0 }}>{roleLabel(member.role)}</Tag>
          {member.flags.can_assign_project_team_leads && !member.is_admin && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('flagAssignTeamLeads', { defaultValue: 'Can assign Team Leads' })}
            </Typography.Text>
          )}
          {member.flags.can_create_projects_from_templates && !member.is_admin && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('flagCreateFromTemplates', { defaultValue: 'Can create projects from templates' })}
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: t('columnAccessType', { defaultValue: 'Access type' }),
      key: 'access_type',
      width: 200,
      render: (_, member) => <AccessTypeCell member={member} />,
    },
    {
      title: t('columnWhatTheySee', { defaultValue: 'What they see' }),
      key: 'what_they_see',
      render: (_, member) => <WhatTheySeeCell member={member} onEdit={handleEdit} />,
    },
    {
      title: t('columnViewAs', { defaultValue: 'View as' }),
      key: 'view_as',
      width: 120,
      fixed: 'right',
      render: (_, member) => {
        const isSelf = member.team_member_id === ownTeamMemberId;
        const button = (
          <Button
            size="small"
            icon={<EyeOutlined />}
            disabled={isSelf || (startingMemberId !== null && startingMemberId !== member.team_member_id)}
            loading={startingMemberId === member.team_member_id}
            onClick={() => void handleViewAs(member)}
            aria-label={t('viewAsAria', {
              defaultValue: 'View Worklenz as {{name}}',
              name: member.name || member.email || '',
            })}
          >
            {t('viewAs', { defaultValue: 'View as' })}
          </Button>
        );
        return isSelf ? (
          <Tooltip title={t('viewAsSelf', { defaultValue: 'This is you' })}>{button}</Tooltip>
        ) : (
          button
        );
      },
    },
  ];

  return (
    <div style={{ width: '100%' }}>
      <WorklenzPageHeader
        title={<span>{t('title', { defaultValue: 'Access Overview' })}</span>}
        style={{ padding: '16px 0 4px' }}
      />
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        {t('description', {
          defaultValue:
            'What every active member of this team can see in Worklenz, computed from the access rules the app enforces. Use “View as” to browse read-only as that person.',
        })}
      </Typography.Paragraph>

      <Card>
        <Flex vertical gap={12}>
          <Flex gap={8} wrap="wrap" align="center" justify="space-between">
            <Flex gap={8} wrap="wrap" align="center">
              <Input
                allowClear
                style={{ width: 260 }}
                placeholder={t('searchPlaceholder', { defaultValue: 'Search people, projects or phases' })}
                aria-label={t('searchPlaceholder', { defaultValue: 'Search people, projects or phases' })}
                suffix={<SearchOutlined />}
                value={filters.search}
                onChange={event => setFilters(prev => ({ ...prev, search: event.target.value }))}
              />
              <Select
                style={{ width: 170 }}
                aria-label={t('roleFilter', { defaultValue: 'Role' })}
                value={filters.role}
                onChange={role => setFilters(prev => ({ ...prev, role }))}
                options={[
                  { value: ALL_FILTER, label: t('allRoles', { defaultValue: 'All roles' }) },
                  ...ROLE_OPTIONS.map(role => ({ value: role, label: roleLabel(role) })),
                ]}
              />
              <Select
                style={{ width: 200 }}
                aria-label={t('accessTypeFilter', { defaultValue: 'Access type' })}
                value={filters.accessType}
                onChange={accessType => setFilters(prev => ({ ...prev, accessType }))}
                options={[
                  { value: ALL_FILTER, label: t('allAccessTypes', { defaultValue: 'All access types' }) },
                  ...ACCESS_TYPE_OPTIONS.map(accessType => ({
                    value: accessType,
                    label: <AccessTypeBadge accessType={accessType} />,
                  })),
                ]}
              />
              <Checkbox
                checked={filters.overriddenOnly}
                onChange={event => setFilters(prev => ({ ...prev, overriddenOnly: event.target.checked }))}
              >
                {t('overriddenOnly', { defaultValue: 'Overridden only' })}
              </Checkbox>
            </Flex>
            <Flex gap={8} align="center">
              {overview && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('lastUpdated', {
                    defaultValue: 'Last updated: {{time}}',
                    time: formatDateTimeWithLocale(overview.generated_at),
                  })}
                </Typography.Text>
              )}
              <Button icon={<SyncOutlined spin={isLoading} />} onClick={() => void load()} disabled={isLoading}>
                {t('refresh', { defaultValue: 'Refresh' })}
              </Button>
            </Flex>
          </Flex>

          <AccessLegend />

          {hasError ? (
            <Alert
              type="error"
              showIcon
              message={t('loadError', { defaultValue: 'The access overview could not be loaded.' })}
              action={
                <Button size="small" onClick={() => void load()}>
                  {t('retry', { defaultValue: 'Retry' })}
                </Button>
              }
            />
          ) : (
            <Table<IAccessOverviewMember>
              rowKey="team_member_id"
              size="small"
              columns={columns}
              dataSource={members}
              loading={isLoading}
              scroll={{ x: 1000 }}
              pagination={{ defaultPageSize: 25, showSizeChanger: true, size: 'small' }}
              locale={{
                emptyText: (
                  <Empty
                    description={
                      overview?.members.length
                        ? t('noMatches', { defaultValue: 'Nobody matches these filters.' })
                        : t('noMembers', { defaultValue: 'No active members yet.' })
                    }
                  />
                ),
              }}
            />
          )}
        </Flex>
      </Card>

      <AccessEditDrawer
        key={editing ? `${editing.member.team_member_id}:${editing.projectId ?? 'add'}` : 'closed'}
        open={editing !== null}
        member={editing?.member ?? null}
        projectId={editing?.projectId ?? null}
        existingProjectIds={editing?.member.projects.map(project => project.project_id) ?? []}
        onClose={() => setEditing(null)}
        onSaved={() => void load()}
      />
    </div>
  );
};

const AccessTypeCell: React.FC<MemberCellProps> = ({ member }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  if (member.is_admin) return <AccessTypeBadge accessType="all_projects" />;

  const parts: string[] = [];
  if (member.counts.whole_projects) {
    parts.push(t('countWholeProjects', { defaultValue: 'Whole projects: {{value}}', value: member.counts.whole_projects }));
  }
  if (member.counts.phase_projects) {
    parts.push(t('countPhases', { defaultValue: 'Phases: {{value}}', value: member.counts.phases }));
  }
  if (member.counts.task_projects) {
    parts.push(t('countTaskProjects', { defaultValue: 'Tasks in projects: {{value}}', value: member.counts.task_projects }));
  }
  return (
    <Flex vertical gap={4} align="flex-start">
      <AccessTypeBadge accessType={member.access_type} />
      {parts.length > 0 && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {parts.join(' · ')}
        </Typography.Text>
      )}
    </Flex>
  );
};

const WhatTheySeeCell: React.FC<WhatTheySeeCellProps> = ({ member, onEdit }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const [isExpanded, setIsExpanded] = useState(false);

  if (member.is_admin) {
    return (
      <Typography.Text>
        {t('allProjectsAdminFullAccess', { defaultValue: 'All projects (Admin — full access)' })}
      </Typography.Text>
    );
  }
  const addButton = (
    <Button
      type="link"
      size="small"
      icon={<PlusOutlined />}
      style={{ padding: 0, alignSelf: 'flex-start' }}
      onClick={() => onEdit(member, null)}
      aria-label={t('addProjectAria', {
        defaultValue: 'Add access to a project for {{name}}',
        name: member.name || member.email || '',
      })}
    >
      {t('addProject', { defaultValue: 'Add project' })}
    </Button>
  );
  if (member.projects.length === 0) {
    return (
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">
          {t('noProjects', { defaultValue: 'No projects: not a member of any project or phase' })}
        </Typography.Text>
        {addButton}
      </Flex>
    );
  }

  const visible = isExpanded ? member.projects : member.projects.slice(0, COLLAPSED_PROJECT_COUNT);
  const hiddenCount = member.projects.length - COLLAPSED_PROJECT_COUNT;

  return (
    <Flex vertical gap={6}>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {visible.map(project => (
          <li key={project.project_id}>
            <ProjectLine project={project} role={member.role} onEdit={() => onEdit(member, project.project_id)} />
          </li>
        ))}
      </ul>
      {hiddenCount > 0 && (
        <Button
          type="link"
          size="small"
          style={{ padding: 0, alignSelf: 'flex-start' }}
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded(value => !value)}
        >
          {isExpanded
            ? t('showLess', { defaultValue: 'Show less' })
            : t('showAll', { defaultValue: 'Show all ({{value}})', value: member.projects.length })}
        </Button>
      )}
      {addButton}
    </Flex>
  );
};

const ProjectLine: React.FC<ProjectLineProps> = ({ project, role, onEdit }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const detail = describeAccessKind(t, project.kind, {
    phaseNames: project.phases.map(phase => phase.name),
    grantedTaskCount: project.override?.granted_task_count ?? 0,
    isNoneOverride: project.override?.level === 'none',
  });
  const tabs = [
    project.tabs.settings && t('tabSettings', { defaultValue: 'Settings' }),
    project.tabs.members && t('tabMembers', { defaultValue: 'Members' }),
    project.tabs.finance && t('tabFinance', { defaultValue: 'Finance' }),
    project.tabs.insights && t('tabInsights', { defaultValue: 'Insights' }),
  ].filter((value): value is string => !!value);

  return (
    <Flex gap={8} align="flex-start" wrap="wrap">
      <LevelBadge level={project.level} />
      <Flex vertical style={{ minWidth: 0, flex: 1 }}>
        <Typography.Text>
          <Typography.Text strong>{project.project_name}</Typography.Text>
          {' — '}
          {detail}
        </Typography.Text>
        {project.override && (
          <OverrideMarker updatedBy={project.override.updated_by_name} updatedAt={project.override.updated_at} />
        )}
        {project.phase_grouping_limited && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {role === 'Team Lead'
              ? t('phaseGroupingTeam', { defaultValue: 'Phase view: only phases with their team’s tasks' })
              : t('phaseGroupingOwn', { defaultValue: 'Phase view: only phases with their tasks' })}
          </Typography.Text>
        )}
        {tabs.length > 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('tabsLine', { defaultValue: 'Can manage: {{tabs}}', tabs: tabs.join(', ') })}
          </Typography.Text>
        )}
      </Flex>
      <Tooltip title={t('editAccess', { defaultValue: 'Edit access' })}>
        <Button
          type="text"
          size="small"
          icon={<EditOutlined />}
          onClick={onEdit}
          aria-label={t('editAccessAria', {
            defaultValue: 'Edit access to {{project}}',
            project: project.project_name,
          })}
        />
      </Tooltip>
    </Flex>
  );
};

const COLLAPSED_PROJECT_COUNT = 4;

const ROLE_LABELS: Record<OverviewRole, { key: string; defaultValue: string }> = {
  Owner: { key: 'roleOwner', defaultValue: 'Owner' },
  Admin: { key: 'roleAdmin', defaultValue: 'Admin' },
  'Team Lead': { key: 'roleTeamLead', defaultValue: 'Team Lead' },
  Member: { key: 'roleMember', defaultValue: 'Member' },
  Guest: { key: 'roleGuest', defaultValue: 'Guest' },
};

interface MemberCellProps {
  member: IAccessOverviewMember;
}

interface WhatTheySeeCellProps extends MemberCellProps {
  onEdit: (member: IAccessOverviewMember, projectId: string | null) => void;
}

interface ProjectLineProps {
  project: IAccessOverviewProject;
  role: OverviewRole;
  onEdit: () => void;
}

interface EditTarget {
  member: IAccessOverviewMember;
  /** null: "+ Add project". */
  projectId: string | null;
}

export default AccessOverviewPage;
