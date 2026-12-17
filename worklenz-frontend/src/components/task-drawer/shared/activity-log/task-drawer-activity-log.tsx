import {
  Timeline,
  Typography,
  Flex,
  ConfigProvider,
  Tag,
  Tooltip,
  Skeleton,
  Button,
  Popover,
} from '@/shared/antd-imports';
import React, { useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import {
  AlignLeft,
  Archive,
  BadgeCheck,
  BarChart3,
  CalendarDays,
  CircleDot,
  Clock3,
  FolderInput,
  Layers,
  MessageSquare,
  Paperclip,
  Pencil,
  Percent,
  Scale,
  Sparkles,
  Tag as TagIcon,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ArrowRightOutlined } from '@/shared/antd-imports';

import {
  IActivityLog,
  IActivityLogAttributeTypes,
  IActivityLogsResponse,
} from '@/types/tasks/task-activity-logs-get-request';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { taskActivityLogsApiService } from '@/api/tasks/task-activity-logs.api.service';
import { useAppSelector } from '@/hooks/useAppSelector';
import { calculateTimeGap } from '@/utils/calculate-time-gap';
import { formatDateTimeWithLocale } from '@/utils/format-date-time-with-locale';
import logger from '@/utils/errorLogger';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAuthService } from '@/hooks/useAuth';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import { ApprovalTag } from '@/components/task-approval/TaskApprovalControl';
import { TASK_APPROVAL_STATES, TaskApprovalState } from '@/types/tasks/task-approval.types';

/** Activity log values of the approval are the raw states; anything else reads as "not approved". */
const toApprovalState = (value?: string | null): TaskApprovalState =>
  TASK_APPROVAL_STATES.find(state => state === value) ?? 'none';

type ActivityFilter = 'all' | 'status' | 'people' | 'dates' | 'comments';

/** Which filter chip each kind of change belongs to ('all' only shows under All). */
const FILTER_OF: Record<string, ActivityFilter> = {
  status: 'status',
  priority: 'status',
  phase: 'status',
  progress: 'status',
  weight: 'status',
  approval: 'status',
  assignee: 'people',
  start_date: 'dates',
  end_date: 'dates',
  estimation: 'dates',
  comment: 'comments',
  attachment: 'comments',
};

/** An icon and colour for each kind of change. */
const KIND_ICON: Record<string, { icon: LucideIcon; tone: string }> = {
  status: { icon: CircleDot, tone: 'blue' },
  priority: { icon: BarChart3, tone: 'orange' },
  phase: { icon: Layers, tone: 'cyan' },
  progress: { icon: Percent, tone: 'blue' },
  weight: { icon: Scale, tone: 'purple' },
  approval: { icon: BadgeCheck, tone: 'green' },
  assignee: { icon: UserRound, tone: 'green' },
  start_date: { icon: CalendarDays, tone: 'magenta' },
  end_date: { icon: CalendarDays, tone: 'magenta' },
  estimation: { icon: Clock3, tone: 'magenta' },
  label: { icon: TagIcon, tone: 'purple' },
  comment: { icon: MessageSquare, tone: 'geekblue' },
  attachment: { icon: Paperclip, tone: 'geekblue' },
  name: { icon: Pencil, tone: 'gray' },
  description: { icon: AlignLeft, tone: 'gray' },
  project: { icon: FolderInput, tone: 'gray' },
  archive: { icon: Archive, tone: 'gray' },
};

const TaskDrawerActivityLog = ({ compact = false }: { compact?: boolean }) => {
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const dispatch = useAppDispatch();
  const [activityLogs, setActivityLogs] = useState<IActivityLogsResponse>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);
  const { selectedTaskId, taskFormViewModel, lastDeletedTaskId } = useAppSelector(state => state.taskDrawerReducer);
  const { mode: themeMode } = useAppSelector(state => state.themeReducer);
  const selectedTaskIdRef = useRef(selectedTaskId);
  selectedTaskIdRef.current = selectedTaskId;
  const lastDeletedTaskIdRef = useRef(lastDeletedTaskId);
  lastDeletedTaskIdRef.current = lastDeletedTaskId;
  const { t, i18n } = useTranslation('task-drawer/task-drawer');
  const { t: tPermissions } = useTranslation('task-permissions');
  const currentSession = useAuthService().getCurrentSession();
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');

  useEffect(() => {
    fetchActivityLogs();
  }, [taskFormViewModel]);

  const fetchActivityLogs = async () => {
    if (!selectedTaskId || selectedTaskId === lastDeletedTaskId) return;
    const requestedTaskId = selectedTaskId;
    setLoading(true);
    try {
      const res = await taskActivityLogsApiService.getActivityLogsByTaskId(requestedTaskId);
      if (
        res.done &&
        selectedTaskIdRef.current === requestedTaskId &&
        lastDeletedTaskIdRef.current !== requestedTaskId
      ) {
        setActivityLogs(res.body);
      }
    } catch (error) {
      logger.error('Error fetching activity logs', error);
    } finally {
      if (selectedTaskIdRef.current === requestedTaskId) {
        setLoading(false);
      }
    }
  };

  const renderAttributeType = (activity: IActivityLog) => {
    const truncateText = (text?: string) => {
      if (!text) return text;
      const div = document.createElement('div');
      div.innerHTML = text;
      const plainText = div.textContent || div.innerText || '';
      return plainText.length > 28 ? `${plainText.slice(0, 27)}...` : plainText;
    };

    // Task view: the sentence already says "added"/"removed", so show just who or which label.
    if (compact && activity.attribute_type === IActivityLogAttributeTypes.ASSIGNEES) {
      return (
        <Flex gap={6} align="center">
          <SingleAvatar avatarUrl={activity.assigned_user?.avatar_url} name={activity.assigned_user?.name} />
          <Typography.Text strong>{activity.assigned_user?.name}</Typography.Text>
        </Flex>
      );
    }
    if (compact && activity.attribute_type === IActivityLogAttributeTypes.LABEL) {
      return <Tag color={activity.label_data?.color_code}>{truncateText(activity.label_data?.name)}</Tag>;
    }

    switch (activity.attribute_type) {
      case IActivityLogAttributeTypes.ASSIGNEES:
        return (
          <Flex gap={4} align="center">
            <SingleAvatar
              avatarUrl={activity.assigned_user?.avatar_url}
              name={activity.assigned_user?.name}
            />
            <Typography.Text>{truncateText(activity.assigned_user?.name)}</Typography.Text>
            <ArrowRightOutlined />
            &nbsp;
            <Tag color={'default'}>
              {activity.log_type === 'create' || activity.log_type === 'assign'
                ? t('taskActivityLogTab.add', { defaultValue: 'ADD' })
                : t('taskActivityLogTab.remove', { defaultValue: 'REMOVE' })}
            </Tag>
          </Flex>
        );

      case IActivityLogAttributeTypes.LABEL:
        return (
          <Flex gap={4} align="center">
            <Tag color={activity.label_data?.color_code}>
              {truncateText(activity.label_data?.name)}
            </Tag>
            <ArrowRightOutlined />
            &nbsp;
            <Tag color={'default'}>
              {activity.log_type === 'create'
                ? t('taskActivityLogTab.add')
                : t('taskActivityLogTab.remove')}
            </Tag>
          </Flex>
        );

      case IActivityLogAttributeTypes.STATUS:
        return (
          <Flex gap={4} align="center">
            <Tag
              color={
                themeMode === 'dark'
                  ? activity.previous_status?.color_code_dark
                  : activity.previous_status?.color_code
              }
            >
              {truncateText(activity.previous_status?.name) || t('taskActivityLogTab.none')}
            </Tag>
            <ArrowRightOutlined />
            &nbsp;
            <Tag
              color={
                themeMode === 'dark'
                  ? activity.next_status?.color_code_dark
                  : activity.next_status?.color_code
              }
            >
              {truncateText(activity.next_status?.name) || t('taskActivityLogTab.none')}
            </Tag>
            {activity.source && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {activity.source}
              </Typography.Text>
            )}
          </Flex>
        );

      case IActivityLogAttributeTypes.PRIORITY:
        return (
          <Flex gap={4} align="center">
            <Tag
              color={
                themeMode === 'dark'
                  ? activity.previous_priority?.color_code_dark
                  : activity.previous_priority?.color_code
              }
            >
              {truncateText(activity.previous_priority?.name) || t('taskActivityLogTab.none')}
            </Tag>
            <ArrowRightOutlined />
            &nbsp;
            <Tag
              color={
                themeMode === 'dark'
                  ? activity.next_priority?.color_code_dark
                  : activity.next_priority?.color_code
              }
            >
              {truncateText(activity.next_priority?.name) || t('taskActivityLogTab.none')}
            </Tag>
          </Flex>
        );

      case IActivityLogAttributeTypes.PHASE:
        return (
          <Flex gap={4} align="center">
            <Tag color={activity.previous_phase?.color_code}>
              {truncateText(activity.previous_phase?.name) || t('taskActivityLogTab.none')}
            </Tag>
            <ArrowRightOutlined />
            &nbsp;
            <Tag color={activity.next_phase?.color_code}>
              {truncateText(activity.next_phase?.name) || t('taskActivityLogTab.none')}
            </Tag>
          </Flex>
        );

      case IActivityLogAttributeTypes.PROJECT:
        return (
          <Flex gap={4} align="center">
            <Tooltip title={activity.previous || t('taskActivityLogTab.none', { defaultValue: 'None' })}>
              <Tag color={'default'} tabIndex={0}>{truncateText(activity.previous) || t('taskActivityLogTab.none', { defaultValue: 'None' })}</Tag>
            </Tooltip>
            <ArrowRightOutlined />
            &nbsp;
            <Tooltip title={activity.current || t('taskActivityLogTab.none', { defaultValue: 'None' })}>
              <Tag color={'default'} tabIndex={0}>{truncateText(activity.current) || t('taskActivityLogTab.none', { defaultValue: 'None' })}</Tag>
            </Tooltip>
          </Flex>
        );

      case IActivityLogAttributeTypes.PROGRESS:
        return (
          <Flex gap={4} align="center">
            <Tag color="blue">{activity.previous || '0'}%</Tag>
            <ArrowRightOutlined />
            &nbsp;
            <Tag color="blue">{activity.current || '0'}%</Tag>
          </Flex>
        );

      case IActivityLogAttributeTypes.WEIGHT:
        return (
          <Flex gap={4} align="center">
            <Tag color="purple">
              {t('taskActivityLogTab.weight')}: {activity.previous || '100'}
            </Tag>
            <ArrowRightOutlined />
            &nbsp;
            <Tag color="purple">
              {t('taskActivityLogTab.weight')}: {activity.current || '100'}
            </Tag>
          </Flex>
        );

      case 'approval':
        return (
          <Flex gap={4} align="center">
            <ApprovalTag state={toApprovalState(activity.previous)} t={tPermissions} />
            <ArrowRightOutlined />
            &nbsp;
            <ApprovalTag state={toApprovalState(activity.current)} t={tPermissions} />
          </Flex>
        );

      default:
        return (
          <Flex gap={4} align="center">
            <Tag color={'default'}>
              {truncateText(activity.previous) || t('taskActivityLogTab.none')}
            </Tag>
            <ArrowRightOutlined />
            &nbsp;
            <Tag color={'default'}>
              {truncateText(activity.current) || t('taskActivityLogTab.none')}
            </Tag>
          </Flex>
        );
    }
  };

  const getLocalizedAttribute = (rawAttribute?: string): string => {
    if (!rawAttribute) return '';
    const normalized = rawAttribute.toLowerCase().replace(/[\s_]+/g, '_');
    switch (normalized) {
      case 'status':
        return t('taskActivityLogTab.attributes.status', { defaultValue: 'status' });
      case 'priority':
        return t('taskActivityLogTab.attributes.priority', { defaultValue: 'priority' });
      case 'phase':
        return t('taskActivityLogTab.attributes.phase', { defaultValue: 'phase' });
      case 'progress':
        return t('taskActivityLogTab.attributes.progress', { defaultValue: 'progress' });
      case 'weight':
        return t('taskActivityLogTab.attributes.weight', { defaultValue: 'weight' });
      case 'name':
        return t('taskActivityLogTab.attributes.name', { defaultValue: 'name' });
      case 'start_date':
        return t('taskActivityLogTab.attributes.startDate', { defaultValue: 'start date' });
      case 'end_date':
        return t('taskActivityLogTab.attributes.endDate', { defaultValue: 'deadline' });
      case 'estimation':
        return t('taskActivityLogTab.attributes.estimation', { defaultValue: 'time estimation' });
      case 'label':
        return t('taskActivityLogTab.attributes.label', { defaultValue: 'label' });
      case 'description':
        return t('taskActivityLogTab.attributes.description', { defaultValue: 'description' });
      case 'attachment':
        return t('taskActivityLogTab.attributes.attachment', { defaultValue: 'attachment' });
      case 'comment':
        return t('taskActivityLogTab.attributes.comment', { defaultValue: 'comment' });
      case 'assignee':
        return t('taskActivityLogTab.attributes.assignee', { defaultValue: 'assignee' });
      case 'project':
        return t('taskActivityLogTab.attributes.project', { defaultValue: 'project' });
      case 'archive':
        return t('taskActivityLogTab.attributes.archive', { defaultValue: 'archive' });
      case 'approval':
        return tPermissions('approval.label', { defaultValue: 'Approval' }).toLowerCase();
      default:
        return rawAttribute;
    }
  };

  const renderActivityAction = (activity: IActivityLog) => {
    const attribute = getLocalizedAttribute(activity.attribute_type);
    const logType = activity.log_type?.toLowerCase();

    let prefix = activity.log_text || '';
    if (logType === 'update') {
      prefix = t('taskActivityLogTab.updatedThe', { defaultValue: 'updated the ' });
    } else if (logType === 'create' || logType === 'assign') {
      prefix = t('taskActivityLogTab.addedA', { defaultValue: 'added ' });
    } else if (logType === 'delete' || logType === 'unassign') {
      prefix = t('taskActivityLogTab.removedA', { defaultValue: 'removed ' });
    }

    const suffix = t('taskActivityLogTab.periodSuffix', { defaultValue: '.' });

    return (
      <>
        <Typography.Text>{prefix}</Typography.Text>
        <Typography.Text strong>{attribute}</Typography.Text>
        <Typography.Text>{suffix}</Typography.Text>
      </>
    );
  };

  useEffect(() => {
    !loading && fetchActivityLogs();
  }, []);

  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const allLogs = activityLogs.logs || [];
  const visibleLogs = hasBusinessAccess
    ? allLogs
    : allLogs.filter(log => {
        if (!log.created_at) return true;
        return new Date(log.created_at).getTime() >= ninetyDaysAgo;
      });
  const lockedCount = hasBusinessAccess ? 0 : allLogs.length - visibleLogs.length;

  if (compact) {
    const kindOf = (activity: IActivityLog) => (activity.attribute_type || '').toLowerCase().replace(/[\s]+/g, '_');
    const shown = visibleLogs.filter(activity => filter === 'all' || FILTER_OF[kindOf(activity)] === filter);
    const dayOf = (value?: string) => (value ? dayjs(value).format('YYYY-MM-DD') : '');
    const dayLabel = (key: string) => {
      const day = dayjs(key, 'YYYY-MM-DD');
      const diff = dayjs().startOf('day').diff(day, 'day');
      if (diff === 0) return t('taskActivityLogTab.today', { defaultValue: 'Today' });
      if (diff === 1) return t('taskActivityLogTab.yesterday', { defaultValue: 'Yesterday' });
      return new Intl.DateTimeFormat(i18n.language, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: day.year() === dayjs().year() ? undefined : 'numeric',
      }).format(day.toDate());
    };
    const clock = (value?: string) =>
      value ? new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '';
    const filters: { key: ActivityFilter; label: string }[] = [
      { key: 'all', label: t('taskActivityLogTab.filters.all', { defaultValue: 'All' }) },
      { key: 'status', label: t('taskActivityLogTab.filters.status', { defaultValue: 'Status' }) },
      { key: 'people', label: t('taskActivityLogTab.filters.people', { defaultValue: 'People' }) },
      { key: 'dates', label: t('taskActivityLogTab.filters.dates', { defaultValue: 'Dates' }) },
      { key: 'comments', label: t('taskActivityLogTab.filters.comments', { defaultValue: 'Comments' }) },
    ];

    // The creation shows last, as part of its own day, only under All.
    const items: { key: string; day: string; render: () => React.ReactNode }[] = shown.map((activity, index) => {
      const kind = KIND_ICON[kindOf(activity)] || { icon: Pencil, tone: 'gray' };
      const Icon = kind.icon;
      return {
        key: `log-${index}`,
        day: dayOf(activity.created_at),
        render: () => (
          <>
            <span className={`activity-event__icon is-${kind.tone}`} aria-hidden>
              <Icon size={14} />
            </span>
            <div className="activity-event__body">
              <Tooltip title={activity.created_at ? formatDateTimeWithLocale(activity.created_at, i18n.language) : ''}>
                <span className="activity-event__time">{clock(activity.created_at)}</span>
              </Tooltip>
              <span className="activity-event__line">
                <b>{activity.done_by?.name}</b> {renderActivityAction(activity)}
              </span>
              <div className="activity-event__change">{renderAttributeType(activity)}</div>
            </div>
          </>
        ),
      };
    });
    if (filter === 'all' && activityLogs.created_at) {
      items.push({
        key: 'created',
        day: dayOf(activityLogs.created_at),
        render: () => (
          <>
            <span className="activity-event__icon is-gray" aria-hidden>
              <Sparkles size={14} />
            </span>
            <div className="activity-event__body">
              <span className="activity-event__time">{clock(activityLogs.created_at)}</span>
              <span className="activity-event__line">
                <b>{activityLogs.name}</b>{' '}
                {t('taskActivityLogTab.createdTask', { defaultValue: 'created the task.' })}
              </span>
            </div>
          </>
        ),
      });
    }

    return (
      <div className="activity-view">
        <div className="activity-filters" role="group">
          {filters.map(item => (
            <button
              key={item.key}
              type="button"
              aria-pressed={filter === item.key}
              className={`activity-filter${filter === item.key ? ' is-on' : ''}`}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <Skeleton active loading={loading}>
          {items.length === 0 ? (
            <p className="activity-empty">
              {t('taskActivityLogTab.nothingHere', { defaultValue: 'No changes of this kind yet.' })}
            </p>
          ) : (
            <ol className="activity-timeline">
              {items.map((item, index) => (
                <React.Fragment key={item.key}>
                  {(index === 0 || items[index - 1].day !== item.day) && (
                    <li className="activity-day">{dayLabel(item.day)}</li>
                  )}
                  <li className={`activity-event${index === items.length - 1 ? ' is-last' : ''}`}>{item.render()}</li>
                </React.Fragment>
              ))}
            </ol>
          )}
          {lockedCount > 0 && (
            <p className="activity-empty">
              {t('taskActivityLogTab.historyLockedBoundary', {
                defaultValue: 'Activity history is limited to the last 90 days on this plan',
              })}{' '}
              <button type="button" className="time-log-link" onClick={() => dispatch(toggleUpgradeModal())}>
                {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
              </button>
            </p>
          )}
        </Skeleton>
      </div>
    );
  }

  return (
    <ConfigProvider
      theme={{
        components: {
          Timeline: { itemPaddingBottom: 32, dotBorderWidth: '1.5px' },
        },
      }}
    >
      <Skeleton active loading={loading}>
        <Timeline style={{ marginBlockStart: 24 }}>
          {visibleLogs.map((activity, index) => (
            <Timeline.Item key={index}>
              <Flex gap={8} align="center">
                <SingleAvatar
                  avatarUrl={activity.done_by?.avatar_url}
                  name={activity.done_by?.name}
                />
                <Flex vertical gap={4}>
                  <Flex gap={4} align="center">
                    <Typography.Text strong>{activity.done_by?.name}</Typography.Text>
                    {renderActivityAction(activity)}
                    <Tooltip
                      title={
                        activity.created_at
                          ? formatDateTimeWithLocale(activity.created_at, i18n.language)
                          : ''
                      }
                    >
                      <Typography.Text strong type="secondary">
                        {activity.created_at
                          ? calculateTimeGap(activity.created_at, i18n.language)
                          : ''}
                      </Typography.Text>
                    </Tooltip>
                  </Flex>
                  {renderAttributeType(activity)}
                </Flex>
              </Flex>
            </Timeline.Item>
          ))}
          <Timeline.Item>
            <Flex gap={8} align="center">
              <SingleAvatar avatarUrl={activityLogs.avatar_url} name={activityLogs.name} />
              <Flex vertical gap={4}>
                <Flex gap={4} align="center">
                  <Typography.Text strong>{activityLogs.name}</Typography.Text>
                  <Typography.Text>
                    {t('taskActivityLogTab.createdTask', { defaultValue: 'created the task.' })}
                  </Typography.Text>
                  <Tooltip
                    title={
                      activityLogs.created_at
                        ? formatDateTimeWithLocale(activityLogs.created_at, i18n.language)
                        : ''
                    }
                  >
                    <Typography.Text strong type="secondary">
                      {activityLogs.created_at
                        ? calculateTimeGap(activityLogs.created_at, i18n.language)
                        : ''}
                    </Typography.Text>
                  </Tooltip>
                </Flex>
              </Flex>
            </Flex>
          </Timeline.Item>
        </Timeline>
        {lockedCount > 0 && (
          <Flex gap={8} style={{ marginTop: 8, marginBottom: 8 }} align="center" justify="space-between">
            <Typography.Text type="secondary">
              {t('taskActivityLogTab.historyLockedBoundary', {
                defaultValue: 'Activity history is limited to the last 90 days on this plan',
              })}
            </Typography.Text>
            <Popover
              trigger="click"
              open={isHistoryPopoverOpen}
              onOpenChange={open => {
                setIsHistoryPopoverOpen(open);
                if (isAppSumoUser) {
                  trackAppSumoEvent(
                    open ? AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN : AppSumoUpsellEvents.UPGRADE_PROMPT_DISMISSED,
                    { feature: 'task_activity_history' }
                  );
                }
              }}
              title={t('taskActivityLogTab.historyLockedTitle', {
                defaultValue: 'Activity History Locked',
              })}
              content={
                <Flex vertical gap={12} style={{ maxWidth: 280 }}>
                  <Typography.Text>
                    {t('taskActivityLogTab.historyLockedBody', {
                      defaultValue:
                        'Task activity beyond 90 days is available on the Business plan.',
                    })}
                  </Typography.Text>
                  <Button
                    type="primary"
                    onClick={() => {
                      setIsHistoryPopoverOpen(false);
                      if (isAppSumoUser) {
                        trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, { feature: 'task_activity_history' });
                        trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, { feature: 'task_activity_history' });
                      }
                      dispatch(toggleUpgradeModal());
                    }}
                  >
                    {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
                  </Button>
                </Flex>
              }
            >
              <Button size="small">
                {t('taskActivityLogTab.viewFullActivity', {
                  defaultValue: 'View activity history',
                })}
              </Button>
            </Popover>
          </Flex>
        )}
      </Skeleton>
    </ConfigProvider>
  );
};

export default TaskDrawerActivityLog;
