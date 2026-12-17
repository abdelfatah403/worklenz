import { DownloadOutlined } from '@/shared/antd-imports';
import { Button, Divider, Flex, Skeleton, Typography, Popover, Tooltip } from '@/shared/antd-imports';
import dayjs from 'dayjs';
import { Download, Play, Plus, Square } from 'lucide-react';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import TimeLogItem from './time-log-item';
import { setTimeLogEditing } from '@/features/task-drawer/task-drawer.slice';
import { useEffect, useState, useCallback } from 'react';
import { TFunction } from 'i18next';

import EmptyListPlaceholder from '@/components/EmptyListPlaceholder';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import TimeLogList from './time-log-list';
import { taskTimeLogsApiService } from '@/api/tasks/task-time-logs.api.service';
import { ITaskLogViewModel } from '@/types/tasks/task-log-view.types';
import TaskTimer from '@/components/taskListCommon/task-timer/task-timer';
import { useTaskTimerWithConflictCheck } from '@/hooks/useTaskTimerWithConflictCheck';
import logger from '@/utils/errorLogger';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAuthService } from '@/hooks/useAuth';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { formatSecondsToTimeString } from '@/utils/time-format.utils';
import { groupContiguousOvernightLogs } from '@/utils/timeUtils';

interface TaskDrawerTimeLogProps {
  t: TFunction;
  refreshTrigger?: number;
  isGuest?: boolean;
  /** Task view: a summary card, who logged how much, and the entries grouped by day. */
  compact?: boolean;
}

/** "12h", "1h 30m", "45m". */
const shortDuration = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return seconds > 0 ? `${Math.round(seconds)}s` : '0m';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
};

/** The calendar day of an entry, in the user's time zone when known: "2026-12-13". */
const dayKey = (value: string | undefined, timeZone?: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(date);
  } catch {
    return dayjs(date).format('YYYY-MM-DD');
  }
};

const TaskDrawerTimeLog = ({ t, refreshTrigger = 0, isGuest = false, compact = false }: TaskDrawerTimeLogProps) => {
  const [timeLoggedList, setTimeLoggedList] = useState<ITaskLogViewModel[]>([]);
  const [totalTimeText, setTotalTimeText] = useState<string>('0s');
  const [subtasksTotalSeconds, setSubtasksTotalSeconds] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);

  const { selectedTaskId, taskFormViewModel } = useAppSelector(state => state.taskDrawerReducer);
  const dispatch = useAppDispatch();
  const currentSession = useAuthService().getCurrentSession();
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');

  const { started, timeString, handleStartTimer, handleStopTimer } = useTaskTimerWithConflictCheck(
    selectedTaskId || '',
    taskFormViewModel?.task?.timer_start_time || null
  );

  // Hidden entirely (not shown as 0s) unless the task has subtasks AND those
  // subtasks actually have logged time — a non-zero total already implies both.
  const showSubtasksLogged = subtasksTotalSeconds > 0;
  const subtasksTimeText = formatSecondsToTimeString(subtasksTotalSeconds);

  const buildTotalTimeText = useCallback((logs: ITaskLogViewModel[]) => {
    let totalLogged = 0;

    for (const log of logs) {
      const timeSpentInSeconds = Number(log.time_spent || '0');
      log.time_spent_text = formatSecondsToTimeString(timeSpentInSeconds);
      totalLogged += timeSpentInSeconds;
    }

    setTotalTimeText(formatSecondsToTimeString(totalLogged));
  }, []);

  const fetchTimeLoggedList = useCallback(async () => {
    if (!selectedTaskId) return;
    try {
      setLoading(true);
      const res = await taskTimeLogsApiService.getByTask(selectedTaskId);
      if (res.done) {
        const grouped = groupContiguousOvernightLogs(res.body.logs || []);
        buildTotalTimeText(grouped);
        setTimeLoggedList(grouped);
        setSubtasksTotalSeconds(res.body.subtasks_total_time_spent || 0);
      }
    } catch (error) {
      logger.error('Failed to fetch time logs', error);
    } finally {
      setLoading(false);
    }
  }, [selectedTaskId, buildTotalTimeText]);

  const handleTimerStop = async () => {
    handleStopTimer();
    await fetchTimeLoggedList();
  };

  const handleExportToExcel = () => {
    if (!selectedTaskId) return;
    taskTimeLogsApiService.exportToExcel(selectedTaskId);
  };

  // Fetch time logs when selectedTaskId changes or refreshTrigger changes
  useEffect(() => {
    fetchTimeLoggedList();
  }, [selectedTaskId, fetchTimeLoggedList, refreshTrigger]);

  const renderTimeLogContent = () => {
    const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const visibleLogs = hasBusinessAccess
      ? timeLoggedList
      : timeLoggedList.filter(log => {
        if (!log.created_at) return true;
        return new Date(log.created_at).getTime() >= ninetyDaysAgo;
      });
    const lockedCount = hasBusinessAccess ? 0 : timeLoggedList.length - visibleLogs.length;

    if (loading) {
      return <Skeleton active />;
    }

    if (visibleLogs.length === 0) {
      return (
        <Flex vertical gap={8} align="center">
          <EmptyListPlaceholder text={t('taskTimeLogTab.noTimeLogsFound')} imageHeight={120} />
        </Flex>
      );
    }

    return (
      <Flex vertical gap={8}>
        <TimeLogList timeLoggedList={visibleLogs} onRefresh={fetchTimeLoggedList} isGuest={isGuest} />
        {lockedCount > 0 && (
          <Flex align="center" justify="space-between">
            <Typography.Text type="secondary">
              {t('taskTimeLogTab.historyLockedBoundary', {
                defaultValue: 'Time log history is limited to the last 90 days on this plan',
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
                    { feature: 'time_log_history' }
                  );
                }
              }}
              title={t('taskTimeLogTab.historyLockedTitle', {
                defaultValue: 'Time Log History Locked',
              })}
              content={
                <Flex vertical gap={12} style={{ maxWidth: 280 }}>
                  <Typography.Text>
                    {t('taskTimeLogTab.historyLockedBody', {
                      defaultValue:
                        'Time log entries beyond 90 days are available on the Business plan.',
                    })}
                  </Typography.Text>
                  <Button
                    type="primary"
                    onClick={() => {
                      setIsHistoryPopoverOpen(false);
                      if (isAppSumoUser) {
                        trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, { feature: 'time_log_history' });
                        trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, { feature: 'time_log_history' });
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
                {t('taskTimeLogTab.viewFullTimeLog', { defaultValue: 'View time log history' })}
              </Button>
            </Popover>
          </Flex>
        )}
      </Flex>
    );
  };

  if (compact) {
    const timeZone = currentSession?.timezone_name || undefined;
    const totalSeconds = timeLoggedList.reduce((sum, log) => sum + Number(log.time_spent || 0), 0);
    const task = taskFormViewModel?.task;
    const estimateSeconds = ((task?.total_hours || 0) * 60 + (task?.total_minutes || 0)) * 60;
    const weekStart = dayjs().startOf('week');
    const weekSeconds = timeLoggedList
      .filter(log => dayjs(log.start_time || log.created_at).isAfter(weekStart))
      .reduce((sum, log) => sum + Number(log.time_spent || 0), 0);

    // Who logged how much, most first.
    const people = Object.values(
      timeLoggedList.reduce<Record<string, { name: string; avatar?: string; seconds: number }>>((all, log) => {
        const key = log.user_id || log.user_name || '?';
        all[key] = all[key] || { name: log.user_name || '', avatar: log.avatar_url, seconds: 0 };
        all[key].seconds += Number(log.time_spent || 0);
        return all;
      }, {})
    ).sort((a, b) => b.seconds - a.seconds);

    // Entries by day, newest day first (entries keep the server's order inside a day).
    const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const visibleLogs = hasBusinessAccess
      ? timeLoggedList
      : timeLoggedList.filter(log => !log.created_at || new Date(log.created_at).getTime() >= ninetyDaysAgo);
    const lockedCount = timeLoggedList.length - visibleLogs.length;
    const days: { key: string; logs: ITaskLogViewModel[]; seconds: number }[] = [];
    for (const log of visibleLogs) {
      const key = dayKey(log.start_time || log.created_at, timeZone);
      let day = days.find(item => item.key === key);
      if (!day) {
        day = { key, logs: [], seconds: 0 };
        days.push(day);
      }
      day.logs.push(log);
      day.seconds += Number(log.time_spent || 0);
    }
    days.sort((a, b) => (a.key < b.key ? 1 : -1));
    const dayLabel = (key: string) => {
      const day = dayjs(key, 'YYYY-MM-DD');
      const diff = dayjs().startOf('day').diff(day, 'day');
      if (diff === 0) return t('taskTimeLogTab.today', { defaultValue: 'Today' });
      if (diff === 1) return t('taskTimeLogTab.yesterday', { defaultValue: 'Yesterday' });
      return new Intl.DateTimeFormat(dayjs.locale(), {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: day.year() === dayjs().year() ? undefined : 'numeric',
      }).format(day.toDate());
    };

    return (
      <div className="time-log-view">
        <div className="time-log-summary">
          <div className="time-log-summary__total">
            <div className="time-log-summary__big">
              {shortDuration(totalSeconds)}
              {estimateSeconds > 0 && (
                <small>
                  {t('taskTimeLogTab.ofEstimate', {
                    defaultValue: 'of {{estimate}} estimate',
                    estimate: shortDuration(estimateSeconds),
                  })}
                </small>
              )}
            </div>
            {estimateSeconds > 0 && (
              <span className="task-view__bar time-log-summary__bar" aria-hidden>
                <i
                  className={totalSeconds > estimateSeconds ? 'is-over' : undefined}
                  style={{ width: `${Math.min(100, (totalSeconds / estimateSeconds) * 100)}%` }}
                />
              </span>
            )}
          </div>
          <div className="time-log-summary__stats">
            <div>
              <b>{shortDuration(weekSeconds)}</b>
              {t('taskTimeLogTab.thisWeek', { defaultValue: 'this week' })}
            </div>
            {showSubtasksLogged && (
              <div>
                <b>{shortDuration(subtasksTotalSeconds)}</b>
                {t('taskTimeLogTab.subtasks', { defaultValue: 'subtasks' })}
              </div>
            )}
          </div>
          {!isGuest && (
            <div className="time-log-summary__actions">
              <Tooltip title={t('taskTimeLogTab.exportToExcel')}>
                <button
                  type="button"
                  className="time-log-btn is-icon"
                  aria-label={t('taskTimeLogTab.exportToExcel')}
                  onClick={handleExportToExcel}
                >
                  <Download size={15} aria-hidden />
                </button>
              </Tooltip>
              <button
                type="button"
                className="time-log-btn"
                onClick={() => dispatch(setTimeLogEditing({ isEditing: true, logBeingEdited: null }))}
              >
                <Plus size={15} aria-hidden />
                {t('taskTimeLogTab.logTime', { defaultValue: 'Log time' })}
              </button>
              <button
                type="button"
                className={`time-log-btn is-primary${started ? ' is-running' : ''}`}
                onClick={started ? handleTimerStop : handleStartTimer}
              >
                {started ? (
                  <Square size={11} fill="currentColor" aria-hidden />
                ) : (
                  <Play size={13} fill="currentColor" aria-hidden />
                )}
                {started ? timeString : t('taskView.startTimer', { defaultValue: 'Start timer' })}
              </button>
            </div>
          )}
        </div>

        {people.length > 0 && (
          <div className="time-log-people">
            {people.map(person => (
              <span key={person.name} className="time-log-person">
                <SingleAvatar avatarUrl={person.avatar} name={person.name} />
                <b>{person.name}</b>
                {shortDuration(person.seconds)}
              </span>
            ))}
          </div>
        )}

        {loading && !timeLoggedList.length ? (
          <Skeleton active />
        ) : days.length === 0 ? (
          <p className="time-log-empty">
            {t('taskTimeLogTab.noTimeLogsFound', { defaultValue: 'No time logged yet' })}
          </p>
        ) : (
          days.map(day => (
            <section key={day.key} className="time-log-day">
              <header>
                <span>{dayLabel(day.key)}</span>
                <span>{shortDuration(day.seconds)}</span>
              </header>
              <div className="time-log-day__list">
                {day.logs.map(log => (
                  <TimeLogItem key={log.id} log={log} onDelete={fetchTimeLoggedList} isGuest={isGuest} variant="row" />
                ))}
              </div>
            </section>
          ))
        )}

        {lockedCount > 0 && (
          <p className="time-log-empty">
            {t('taskTimeLogTab.historyLockedBoundary', {
              defaultValue: 'Time log history is limited to the last 90 days on this plan',
            })}{' '}
            <button type="button" className="time-log-link" onClick={() => dispatch(toggleUpgradeModal())}>
              {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
            </button>
          </p>
        )}
      </div>
    );
  }

  return (
    <Flex vertical justify="space-between" style={{ width: '100%', height: '78vh' }}>
      <Flex vertical>
        <Flex align="center" justify="space-between" style={{ width: '100%' }}>
          <Flex gap={12} align="center">
            <Typography.Text type="secondary">
              {t('taskTimeLogTab.totalLogged', { defaultValue: 'Total Logged' })}: {totalTimeText}
            </Typography.Text>
            {showSubtasksLogged && (
              <Typography.Text type="secondary">
                {t('taskTimeLogTab.subtasksLogged', { defaultValue: 'Subtasks Logged' })}:{' '}
                {subtasksTimeText}
              </Typography.Text>
            )}
          </Flex>
          <Flex gap={8} align="center">
            {!isGuest && (
              <>
                <TaskTimer
                  taskId={selectedTaskId || ''}
                  started={started}
                  handleStartTimer={handleStartTimer}
                  handleStopTimer={handleTimerStop}
                  timeString={timeString}
                />
                <Button size="small" icon={<DownloadOutlined />} onClick={handleExportToExcel}>
                  {t('taskTimeLogTab.exportToExcel')}
                </Button>
              </>
            )}
          </Flex>
        </Flex>
        <Divider style={{ marginBlock: 8 }} />
        {renderTimeLogContent()}
      </Flex>
    </Flex>
  );
};

export default TaskDrawerTimeLog;
