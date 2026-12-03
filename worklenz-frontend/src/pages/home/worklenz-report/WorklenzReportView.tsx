import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs, { Dayjs } from 'dayjs';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Collapse,
  DatePicker,
  Empty,
  Flex,
  Input,
  Progress,
  Row,
  Select,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
  ClockCircleOutlined,
  FolderOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  theme,
} from '@/shared/antd-imports';
import { CopyOutlined, FileTextOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import {
  useGetWorklenzReportMemberDetailQuery,
  useGetWorklenzReportTeamsQuery,
} from '@/api/worklenz-report/worklenz-report.api.service';
import {
  IWorklenzReportMemberSummary,
  IWorklenzReportProjectItem,
  IWorklenzReportTaskItem,
  IWorklenzReportTimeLogItem,
} from '@/types/worklenz-report/worklenz-report.types';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useDocumentTitle } from '@/hooks/useDoumentTItle';

const { RangePicker } = DatePicker;

const formatMinutes = (minutes: number): string => {
  const safe = Math.max(0, Math.round(minutes || 0));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
};

const formatDate = (iso: string | null): string => {
  if (!iso) return '—';
  const parsed = dayjs(iso);
  return parsed.isValid() ? parsed.format('MMM D, YYYY') : '—';
};

export const WorklenzReportView: React.FC = () => {
  const { t } = useTranslation('worklenz-report');
  const { token } = theme.useToken();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDark = themeMode === 'dark';

  useDocumentTitle(t('pageTitle', { defaultValue: 'Worklenz Report' }));

  const [searchInput, setSearchInput] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [taskSearch, setTaskSearch] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState<'all' | 'todo' | 'doing' | 'done' | 'overdue'>('all');
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);

  const {
    data: teamsRes,
    isLoading: isTeamsLoading,
    isFetching: isTeamsFetching,
    isError: isTeamsError,
    refetch: refetchTeams,
  } = useGetWorklenzReportTeamsQuery(
    searchInput.trim() ? { search: searchInput.trim() } : undefined
  );

  const teams = useMemo(() => teamsRes?.body?.teams ?? [], [teamsRes]);
  const totals = teamsRes?.body?.totals;

  const startDateParam = dateRange?.[0] ? dateRange[0].format('YYYY-MM-DD') : undefined;
  const endDateParam = dateRange?.[1] ? dateRange[1].format('YYYY-MM-DD') : undefined;

  const {
    data: memberDetailRes,
    isLoading: isDetailLoading,
    isFetching: isDetailFetching,
    isError: isDetailError,
    refetch: refetchDetail,
  } = useGetWorklenzReportMemberDetailQuery(
    {
      teamMemberId: selectedMemberId ?? '',
      startDate: startDateParam,
      endDate: endDateParam,
    },
    { skip: !selectedMemberId }
  );

  const memberDetail = memberDetailRes?.body ?? null;

  const filteredTasks = useMemo(() => {
    const tasks = memberDetail?.tasks ?? [];
    const searchLower = taskSearch.trim().toLowerCase();
    const nowMs = Date.now();

    return tasks.filter(task => {
      if (taskStatusFilter === 'todo' && !task.is_todo) return false;
      if (taskStatusFilter === 'doing' && !task.is_doing) return false;
      if (taskStatusFilter === 'done' && !task.is_completed) return false;
      if (
        taskStatusFilter === 'overdue' &&
        (task.is_completed || !task.end_date || new Date(task.end_date).getTime() >= nowMs)
      ) {
        return false;
      }
      if (searchLower) {
        const matchesName = task.name.toLowerCase().includes(searchLower);
        const matchesProject = task.project_name.toLowerCase().includes(searchLower);
        const matchesStatus = (task.status_name || '').toLowerCase().includes(searchLower);
        if (!matchesName && !matchesProject && !matchesStatus) return false;
      }
      return true;
    });
  }, [memberDetail?.tasks, taskSearch, taskStatusFilter]);

  const taskColumns: ColumnsType<IWorklenzReportTaskItem> = useMemo(
    () => [
      {
        title: t('taskColumn', { defaultValue: 'Task' }),
        dataIndex: 'name',
        key: 'name',
        ellipsis: true,
        render: (name: string, record) => (
          <Flex vertical gap={2}>
            <Typography.Text strong style={{ fontSize: 13 }}>
              {name}
            </Typography.Text>
            <Flex align="center" gap={6}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: record.project_color || token.colorPrimary,
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {record.project_name}
              </Typography.Text>
            </Flex>
          </Flex>
        ),
      },
      {
        title: t('statusColumn', { defaultValue: 'Status' }),
        dataIndex: 'status_name',
        key: 'status_name',
        width: 140,
        render: (statusName: string | null, record) => (
          <Tag
            color={
              (isDark ? record.status_color_dark : record.status_color) ||
              (record.is_completed ? 'success' : record.is_doing ? 'processing' : 'default')
            }
          >
            {statusName || t('unknownStatus', { defaultValue: 'No status' })}
          </Tag>
        ),
      },
      {
        title: t('priorityColumn', { defaultValue: 'Priority' }),
        dataIndex: 'priority_name',
        key: 'priority_name',
        width: 110,
        render: (priority: string | null, record) =>
          priority ? (
            <Tag color={record.priority_color || undefined}>{priority}</Tag>
          ) : (
            <Typography.Text type="secondary">—</Typography.Text>
          ),
      },
      {
        title: t('dueDateColumn', { defaultValue: 'Due Date' }),
        dataIndex: 'end_date',
        key: 'end_date',
        width: 130,
        render: (endDate: string | null, record) => {
          const isOverdue =
            !record.is_completed && endDate && new Date(endDate).getTime() < Date.now();
          return (
            <Typography.Text type={isOverdue ? 'danger' : undefined} style={{ fontSize: 12 }}>
              {formatDate(endDate)}
            </Typography.Text>
          );
        },
      },
      {
        title: t('timeLoggedColumn', { defaultValue: 'Time Logged' }),
        dataIndex: 'logged_minutes',
        key: 'logged_minutes',
        width: 120,
        align: 'right',
        render: (minutes: number) => (
          <Typography.Text style={{ fontSize: 12 }}>{formatMinutes(minutes)}</Typography.Text>
        ),
      },
    ],
    [isDark, t, token.colorPrimary]
  );

  const timeLogColumns: ColumnsType<IWorklenzReportTimeLogItem> = useMemo(
    () => [
      {
        title: t('dateColumn', { defaultValue: 'Date' }),
        dataIndex: 'created_at',
        key: 'created_at',
        width: 140,
        render: (createdAt: string) => (
          <Typography.Text style={{ fontSize: 12 }}>
            {dayjs(createdAt).isValid() ? dayjs(createdAt).format('MMM D, YYYY HH:mm') : '—'}
          </Typography.Text>
        ),
      },
      {
        title: t('projectAndTaskColumn', { defaultValue: 'Project / Task' }),
        dataIndex: 'task_name',
        key: 'task_name',
        ellipsis: true,
        render: (taskName: string, record) => (
          <Flex vertical gap={2}>
            <Typography.Text strong style={{ fontSize: 13 }}>
              {taskName}
            </Typography.Text>
            <Flex align="center" gap={6}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: record.project_color || token.colorPrimary,
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {record.project_name}
              </Typography.Text>
            </Flex>
          </Flex>
        ),
      },
      {
        title: t('descriptionColumn', { defaultValue: 'Description' }),
        dataIndex: 'description',
        key: 'description',
        ellipsis: true,
        render: (desc: string | null) => (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {desc || '—'}
          </Typography.Text>
        ),
      },
      {
        title: t('durationColumn', { defaultValue: 'Duration' }),
        dataIndex: 'time_spent',
        key: 'time_spent',
        width: 110,
        align: 'right',
        render: (minutes: number) => (
          <Tag icon={<ClockCircleOutlined />} color="blue">
            {formatMinutes(minutes)}
          </Tag>
        ),
      },
    ],
    [t, token.colorPrimary]
  );

  const projectColumns: ColumnsType<IWorklenzReportProjectItem> = useMemo(
    () => [
      {
        title: t('projectColumn', { defaultValue: 'Project' }),
        dataIndex: 'name',
        key: 'name',
        render: (name: string, record) => (
          <Flex align="center" gap={8}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: record.color_code || token.colorPrimary,
                display: 'inline-block',
                flexShrink: 0,
              }}
            />
            <Typography.Text strong style={{ fontSize: 13 }}>
              {name}
            </Typography.Text>
          </Flex>
        ),
      },
      {
        title: t('statusColumn', { defaultValue: 'Status' }),
        dataIndex: 'status_name',
        key: 'status_name',
        width: 130,
        render: (status: string | null, record) =>
          status ? (
            <Tag color={record.status_color || undefined}>{status}</Tag>
          ) : (
            <Typography.Text type="secondary">—</Typography.Text>
          ),
      },
      {
        title: t('progressColumn', { defaultValue: 'Tasks Progress' }),
        key: 'progress',
        width: 180,
        render: (_value, record) => {
          const pct =
            record.tasks_count > 0
              ? Math.round((record.completed_tasks_count / record.tasks_count) * 100)
              : 0;
          return (
            <Flex align="center" gap={8}>
              <Progress percent={pct} size="small" style={{ flex: 1, marginBottom: 0 }} />
              <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                {record.completed_tasks_count}/{record.tasks_count}
              </Typography.Text>
            </Flex>
          );
        },
      },
      {
        title: t('timeLoggedColumn', { defaultValue: 'Time Logged' }),
        dataIndex: 'total_time_minutes',
        key: 'total_time_minutes',
        width: 120,
        align: 'right',
        render: (minutes: number) => (
          <Typography.Text style={{ fontSize: 12 }}>{formatMinutes(minutes)}</Typography.Text>
        ),
      },
    ],
    [t, token.colorPrimary]
  );

  const handleSelectMember = (member: IWorklenzReportMemberSummary) => {
    setSelectedMemberId(member.team_member_id);
    setTaskSearch('');
    setTaskStatusFilter('all');
  };

  const defaultActiveTeamKeys = useMemo(() => teams.map(team => team.id), [teams]);

  return (
    <div style={{ padding: 24, height: '100%', boxSizing: 'border-box', overflowY: 'auto' }}>
      {/* Header */}
      <Flex
        justify="space-between"
        align="flex-start"
        wrap="wrap"
        gap={16}
        style={{ marginBottom: 20 }}
      >
        <div>
          <Space size={10} align="center">
            <FileTextOutlined style={{ fontSize: 22, color: token.colorPrimary }} />
            <Typography.Title level={3} style={{ margin: 0 }}>
              {t('pageTitle', { defaultValue: 'Worklenz Report' })}
            </Typography.Title>
          </Space>
          <Typography.Text type="secondary" style={{ display: 'block', marginTop: 4 }}>
            {t('pageSubtitle', {
              defaultValue:
                'Browse all teams, inspect every member, and review their tasks, projects, and logged time.',
            })}
          </Typography.Text>
        </div>

        <Space wrap>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
            placeholder={t('searchTeamsOrMembers', {
              defaultValue: 'Search teams or members...',
            })}
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            style={{ width: 260 }}
          />
          <Button
            icon={<ReloadOutlined />}
            loading={isTeamsFetching || isDetailFetching}
            onClick={() => {
              void refetchTeams();
              if (selectedMemberId) void refetchDetail();
            }}
          >
            {t('refresh', { defaultValue: 'Refresh' })}
          </Button>
        </Space>
      </Flex>

      {/* Organization-wide summary row */}
      {totals && (
        <Row gutter={[12, 12]} style={{ marginBottom: 20 }}>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderRadius: 8 }}>
              <Statistic
                title={t('totalTeams', { defaultValue: 'Teams' })}
                value={totals.teams_count}
                prefix={<TeamOutlined style={{ color: token.colorPrimary }} />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderRadius: 8 }}>
              <Statistic
                title={t('totalMembers', { defaultValue: 'Members' })}
                value={totals.members_count}
                prefix={<UserOutlined style={{ color: token.colorSuccess }} />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderRadius: 8 }}>
              <Statistic
                title={t('totalTasks', { defaultValue: 'Tasks' })}
                value={totals.tasks_count}
                suffix={
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    ({totals.completed_tasks_count} {t('doneShort', { defaultValue: 'done' })})
                  </Typography.Text>
                }
                prefix={<CheckCircleOutlined style={{ color: token.colorInfo }} />}
              />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small" style={{ borderRadius: 8 }}>
              <Statistic
                title={t('totalTimeLogged', { defaultValue: 'Total Time Logged' })}
                value={formatMinutes(totals.total_time_minutes)}
                prefix={<ClockCircleOutlined style={{ color: token.colorWarning }} />}
              />
            </Card>
          </Col>
        </Row>
      )}

      {isTeamsError && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('loadErrorTitle', { defaultValue: 'Failed to load Worklenz Report' })}
          description={t('loadErrorBody', {
            defaultValue: 'Please check your connection and try refreshing.',
          })}
          action={
            <Button size="small" onClick={() => void refetchTeams()}>
              {t('retry', { defaultValue: 'Retry' })}
            </Button>
          }
        />
      )}

      {/* Main Master-Detail Content */}
      <Row gutter={[16, 16]} align="top">
        {/* Left column: Teams & Members list */}
        <Col xs={24} lg={9} xl={8}>
          <Card
            title={
              <Space>
                <TeamOutlined />
                <span>{t('teamsAndMembers', { defaultValue: 'Teams & Members' })}</span>
              </Space>
            }
            size="small"
            styles={{ body: { padding: 12, maxHeight: 'calc(100vh - 300px)', overflowY: 'auto' } }}
            style={{ borderRadius: 8 }}
          >
            {isTeamsLoading ? (
              <Skeleton active paragraph={{ rows: 8 }} />
            ) : teams.length === 0 ? (
              <Empty
                description={t('noTeamsFound', { defaultValue: 'No teams or members found' })}
              />
            ) : (
              <Collapse
                ghost
                defaultActiveKey={defaultActiveTeamKeys}
                items={teams.map(team => ({
                  key: team.id,
                  label: (
                    <Flex justify="space-between" align="center" gap={8} style={{ width: '100%' }}>
                      <Typography.Text strong ellipsis style={{ maxWidth: 180 }}>
                        {team.name}
                      </Typography.Text>
                      <Space size={6}>
                        <Badge
                          count={team.members_count}
                          showZero
                          style={{ backgroundColor: token.colorPrimary }}
                        />
                        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                          {formatMinutes(team.total_time_minutes)}
                        </Typography.Text>
                      </Space>
                    </Flex>
                  ),
                  children:
                    team.members.length === 0 ? (
                      <Typography.Text type="secondary" style={{ fontSize: 12, paddingLeft: 8 }}>
                        {t('noMembersInTeam', { defaultValue: 'No active members in this team' })}
                      </Typography.Text>
                    ) : (
                      <Flex vertical gap={6}>
                        {team.members.map(member => {
                          const isSelected = selectedMemberId === member.team_member_id;
                          return (
                            <button
                              key={member.team_member_id}
                              type="button"
                              onClick={() => handleSelectMember(member)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 10,
                                width: '100%',
                                textAlign: 'left',
                                padding: '8px 10px',
                                borderRadius: 8,
                                cursor: 'pointer',
                                border: `1px solid ${
                                  isSelected ? token.colorPrimary : token.colorBorderSecondary
                                }`,
                                background: isSelected
                                  ? token.colorPrimaryBg
                                  : token.colorBgContainer,
                                transition: 'all 0.15s ease',
                              }}
                            >
                              <Avatar
                                size={34}
                                src={member.avatar_url || undefined}
                                icon={<UserOutlined />}
                                style={{ flexShrink: 0 }}
                              />
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <Flex justify="space-between" align="center" gap={6}>
                                  <Typography.Text strong ellipsis style={{ fontSize: 13 }}>
                                    {member.name}
                                  </Typography.Text>
                                  <Tag
                                    style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}
                                    color={
                                      member.role_name === 'Owner'
                                        ? 'gold'
                                        : member.role_name === 'Admin'
                                          ? 'blue'
                                          : member.role_name === 'Team Lead'
                                            ? 'purple'
                                            : 'default'
                                    }
                                  >
                                    {member.role_name}
                                  </Tag>
                                </Flex>
                                <Flex
                                  justify="space-between"
                                  align="center"
                                  gap={8}
                                  style={{ marginTop: 2 }}
                                >
                                  <Typography.Text
                                    type="secondary"
                                    ellipsis
                                    style={{ fontSize: 11 }}
                                  >
                                    {member.job_title || member.email}
                                  </Typography.Text>
                                  <Typography.Text
                                    type="secondary"
                                    style={{ fontSize: 11, whiteSpace: 'nowrap' }}
                                  >
                                    {member.tasks_count} {t('tasksShort', { defaultValue: 'tasks' })}{' '}
                                    · {formatMinutes(member.total_time_minutes)}
                                  </Typography.Text>
                                </Flex>
                              </div>
                            </button>
                          );
                        })}
                      </Flex>
                    ),
                }))}
              />
            )}
          </Card>
        </Col>

        {/* Right column: Selected Employee Details */}
        <Col xs={24} lg={15} xl={16}>
          {!selectedMemberId ? (
            <Card
              style={{
                borderRadius: 8,
                minHeight: 420,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('selectMemberPrompt', {
                  defaultValue:
                    'Select an employee from any team to view their tasks, projects, and logged time.',
                })}
              />
            </Card>
          ) : isDetailLoading ? (
            <Card style={{ borderRadius: 8 }}>
              <Skeleton avatar active paragraph={{ rows: 10 }} />
            </Card>
          ) : isDetailError || !memberDetail ? (
            <Alert
              type="error"
              showIcon
              message={t('memberLoadError', { defaultValue: 'Failed to load employee report' })}
              action={
                <Button size="small" onClick={() => void refetchDetail()}>
                  {t('retry', { defaultValue: 'Retry' })}
                </Button>
              }
            />
          ) : (
            <Flex vertical gap={16}>
              {/* Employee Profile Header */}
              <Card size="small" style={{ borderRadius: 8 }}>
                <Flex justify="space-between" align="center" wrap="wrap" gap={16}>
                  <Flex align="center" gap={14}>
                    <Avatar
                      size={52}
                      src={memberDetail.member.avatar_url || undefined}
                      icon={<UserOutlined />}
                    />
                    <div>
                      <Space size={8} wrap>
                        <Typography.Title level={4} style={{ margin: 0 }}>
                          {memberDetail.member.name}
                        </Typography.Title>
                        <Tag color="blue">{memberDetail.member.role_name}</Tag>
                        <Tag icon={<TeamOutlined />}>{memberDetail.member.team_name}</Tag>
                      </Space>
                      <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                        {[memberDetail.member.job_title, memberDetail.member.email]
                          .filter(Boolean)
                          .join(' · ')}
                      </Typography.Text>
                      <Flex align="center" gap={6} style={{ marginTop: 4 }}>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 11, fontFamily: 'monospace' }}
                        >
                          ID: {memberDetail.member.id || memberDetail.member.team_member_id}
                        </Typography.Text>
                        <Tooltip title={t('copyId', { defaultValue: 'Copy ID' })}>
                          <Button
                            type="text"
                            size="small"
                            icon={<CopyOutlined style={{ fontSize: 12 }} />}
                            aria-label={t('copyId', { defaultValue: 'Copy ID' })}
                            onClick={async () => {
                              const id =
                                memberDetail.member.id || memberDetail.member.team_member_id;
                              try {
                                await navigator.clipboard.writeText(id);
                                message.success(
                                  t('idCopied', { defaultValue: 'ID copied to clipboard' })
                                );
                              } catch {
                                message.error(
                                  t('idCopyFailed', { defaultValue: 'Failed to copy ID' })
                                );
                              }
                            }}
                          />
                        </Tooltip>
                      </Flex>
                    </div>
                  </Flex>

                  <RangePicker
                    allowClear
                    value={dateRange}
                    onChange={val => setDateRange(val)}
                    placeholder={[
                      t('startDatePlaceholder', { defaultValue: 'Start date' }),
                      t('endDatePlaceholder', { defaultValue: 'End date' }),
                    ]}
                  />
                </Flex>
              </Card>

              {/* Employee Stat Cards */}
              <Row gutter={[12, 12]}>
                <Col xs={12} sm={8} md={4}>
                  <Card size="small" style={{ borderRadius: 8 }}>
                    <Statistic
                      title={t('statTotalTasks', { defaultValue: 'Tasks' })}
                      value={memberDetail.summary.total_tasks}
                      valueStyle={{ fontSize: 20 }}
                    />
                  </Card>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <Card size="small" style={{ borderRadius: 8 }}>
                    <Statistic
                      title={t('statTodo', { defaultValue: 'To Do' })}
                      value={memberDetail.summary.todo_tasks}
                      valueStyle={{ fontSize: 20 }}
                    />
                  </Card>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <Card size="small" style={{ borderRadius: 8 }}>
                    <Statistic
                      title={t('statInProgress', { defaultValue: 'In Progress' })}
                      value={memberDetail.summary.in_progress_tasks}
                      valueStyle={{ fontSize: 20, color: token.colorInfo }}
                    />
                  </Card>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <Card size="small" style={{ borderRadius: 8 }}>
                    <Statistic
                      title={t('statCompleted', { defaultValue: 'Done' })}
                      value={memberDetail.summary.completed_tasks}
                      valueStyle={{ fontSize: 20, color: token.colorSuccess }}
                    />
                  </Card>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <Card size="small" style={{ borderRadius: 8 }}>
                    <Statistic
                      title={t('statOverdue', { defaultValue: 'Overdue' })}
                      value={memberDetail.summary.overdue_tasks}
                      prefix={
                        memberDetail.summary.overdue_tasks > 0 ? (
                          <ExclamationCircleOutlined />
                        ) : undefined
                      }
                      valueStyle={{
                        fontSize: 20,
                        color:
                          memberDetail.summary.overdue_tasks > 0 ? token.colorError : undefined,
                      }}
                    />
                  </Card>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <Card size="small" style={{ borderRadius: 8 }}>
                    <Statistic
                      title={t('statTimeLogged', { defaultValue: 'Time Logged' })}
                      value={formatMinutes(memberDetail.summary.total_time_minutes)}
                      valueStyle={{ fontSize: 18, color: token.colorPrimary }}
                    />
                  </Card>
                </Col>
              </Row>

              {/* Detailed Tabs: Tasks, Time Logs, Projects */}
              <Card size="small" style={{ borderRadius: 8 }}>
                <Tabs
                  defaultActiveKey="tasks"
                  items={[
                    {
                      key: 'tasks',
                      label: (
                        <Space size={6}>
                          <CheckCircleOutlined />
                          <span>
                            {t('tasksTab', { defaultValue: 'Tasks' })} (
                            {memberDetail.tasks.length})
                          </span>
                        </Space>
                      ),
                      children: (
                        <Flex vertical gap={12}>
                          <Flex gap={10} wrap="wrap">
                            <Input
                              allowClear
                              prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
                              placeholder={t('searchTasksPlaceholder', {
                                defaultValue: 'Search tasks or projects...',
                              })}
                              value={taskSearch}
                              onChange={e => setTaskSearch(e.target.value)}
                              style={{ width: 240 }}
                            />
                            <Select
                              value={taskStatusFilter}
                              onChange={val => setTaskStatusFilter(val)}
                              style={{ width: 160 }}
                              options={[
                                { value: 'all', label: t('filterAll', { defaultValue: 'All statuses' }) },
                                { value: 'todo', label: t('statTodo', { defaultValue: 'To Do' }) },
                                {
                                  value: 'doing',
                                  label: t('statInProgress', { defaultValue: 'In Progress' }),
                                },
                                {
                                  value: 'done',
                                  label: t('statCompleted', { defaultValue: 'Done' }),
                                },
                                {
                                  value: 'overdue',
                                  label: t('statOverdue', { defaultValue: 'Overdue' }),
                                },
                              ]}
                            />
                          </Flex>
                          <Table<IWorklenzReportTaskItem>
                            rowKey="id"
                            size="small"
                            columns={taskColumns}
                            dataSource={filteredTasks}
                            pagination={{ pageSize: 10, showSizeChanger: true }}
                            scroll={{ x: 'max-content' }}
                            locale={{
                              emptyText: t('noTasksForMember', {
                                defaultValue: 'No tasks assigned to this employee.',
                              }),
                            }}
                          />
                        </Flex>
                      ),
                    },
                    {
                      key: 'time-logs',
                      label: (
                        <Space size={6}>
                          <ClockCircleOutlined />
                          <span>
                            {t('timeLogsTab', { defaultValue: 'Time Logs' })} (
                            {memberDetail.time_logs.length})
                          </span>
                        </Space>
                      ),
                      children: (
                        <Table<IWorklenzReportTimeLogItem>
                          rowKey="id"
                          size="small"
                          columns={timeLogColumns}
                          dataSource={memberDetail.time_logs}
                          pagination={{ pageSize: 10, showSizeChanger: true }}
                          scroll={{ x: 'max-content' }}
                          locale={{
                            emptyText: t('noTimeLogsForMember', {
                              defaultValue: 'No time logs recorded for this period.',
                            }),
                          }}
                        />
                      ),
                    },
                    {
                      key: 'projects',
                      label: (
                        <Space size={6}>
                          <FolderOutlined />
                          <span>
                            {t('projectsTab', { defaultValue: 'Projects' })} (
                            {memberDetail.projects.length})
                          </span>
                        </Space>
                      ),
                      children: (
                        <Table<IWorklenzReportProjectItem>
                          rowKey="id"
                          size="small"
                          columns={projectColumns}
                          dataSource={memberDetail.projects}
                          pagination={{ pageSize: 10 }}
                          scroll={{ x: 'max-content' }}
                          locale={{
                            emptyText: t('noProjectsForMember', {
                              defaultValue: 'This employee is not assigned to any projects yet.',
                            }),
                          }}
                        />
                      ),
                    },
                  ]}
                />
              </Card>
            </Flex>
          )}
        </Col>
      </Row>
    </div>
  );
};

export default WorklenzReportView;
