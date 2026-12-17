import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Divider, Dropdown, Flex, Modal, Popconfirm, Typography, Space } from '@/shared/antd-imports';
import { MoreHorizontal, Pencil, Timer, Trash2 } from 'lucide-react';
import { ITaskLogViewModel } from '@/types/tasks/task-log-view.types';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { formatLogTimeline } from '@/utils/format-date-time-with-user-timezone';
import { calculateTimeGap } from '@/utils/calculate-time-gap';
import './time-log-item.css';
import { taskTimeLogsApiService } from '@/api/tasks/task-time-logs.api.service';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { setTimeLogEditing } from '@/features/task-drawer/task-drawer.slice';
import { useAuthService } from '@/hooks/useAuth';
import useIsProjectManager from '@/hooks/useIsProjectManager';

type TimeLogItemProps = {
  log: ITaskLogViewModel;
  onDelete?: () => void;
  isGuest?: boolean;
  /** Task view: one row (person, note, times, duration pill) with Edit/Delete in a ⋯ menu. */
  variant?: 'row';
};

/** "5:30 PM", in the user's time zone when it is known. */
const clockTime = (value: string | undefined, timeZone?: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
  }
};

/** "5h", "1h 30m", "45m". */
const shortDuration = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return `${Math.max(0, Math.round(seconds))}s`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
};

const TimeLogItem = ({ log, onDelete, isGuest = false, variant }: TimeLogItemProps) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const {
    user_name,
    avatar_url,
    time_spent_text,
    logged_by_timer,
    created_at,
    user_id,
    description,
  } = log;
  const { selectedTaskId, taskFormViewModel } = useAppSelector(
    state => state.taskDrawerReducer
  );
  const dispatch = useAppDispatch();
  const authService = useAuthService();
  const currentSession = authService.getCurrentSession();
  const projectId = taskFormViewModel?.task?.project_id ?? null;
  const isProjectManager = useIsProjectManager(projectId);
  const isOwnerOrAdmin = authService.isOwnerOrAdmin();

  const renderLoggedByTimer = () => {
    if (!logged_by_timer) return null;
    return (
      <>
        via Timer about{' '}
        <Typography.Text strong style={{ fontSize: 15 }}>
          {logged_by_timer}
        </Typography.Text>
      </>
    );
  };

  const isOwnLog = user_id === currentSession?.id;
  // Own logs, or Owner/Admin / PM on this project (full task actions).
  const canManageLog =
    !isGuest && (isOwnLog || isOwnerOrAdmin || isProjectManager);

  const handleDeleteTimeLog = async () => {
    if (!selectedTaskId) return;
    const idsToDelete =
      log.part_log_ids && log.part_log_ids.length > 0 ? log.part_log_ids : log.id ? [log.id] : [];
    if (idsToDelete.length === 0) return;

    let allDone = true;
    for (const id of idsToDelete) {
      const res = await taskTimeLogsApiService.delete(id, selectedTaskId);
      if (!res.done) {
        allDone = false;
      }
    }
    if (allDone && onDelete) {
      onDelete();
    }
  };

  const handleEdit = () => {
    dispatch(
      setTimeLogEditing({
        isEditing: true,
        logBeingEdited: log,
      })
    );
  };

  const [modal, modalContextHolder] = Modal.useModal();

  if (variant === 'row') {
    const timeZone = currentSession?.timezone_name || undefined;
    const start = clockTime(log.start_time || created_at, timeZone);
    const end = clockTime(log.end_time, timeZone);
    return (
      <div className="time-log-row">
        {modalContextHolder}
        <SingleAvatar avatarUrl={avatar_url} name={user_name} />
        <div className="time-log-row__main">
          <div className="time-log-row__who">
            {user_name}
            {logged_by_timer && (
              <span className="time-log-row__tag">
                <Timer size={11} aria-hidden />
                {t('taskTimeLogTab.timer', { defaultValue: 'Timer' })}
              </span>
            )}
          </div>
          {description && <div className="time-log-row__note">{description}</div>}
        </div>
        <div className="time-log-row__time">
          {start && (
            <span className="time-log-row__range">
              {start}
              {end && ` – ${end}`}
            </span>
          )}
          <span className="time-log-row__dur">{shortDuration(Number(log.time_spent || 0))}</span>
        </div>
        {canManageLog && (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              items: [
                {
                  key: 'edit',
                  icon: <Pencil size={14} aria-hidden />,
                  label: t('taskTimeLogTab.edit', { defaultValue: 'Edit' }),
                  onClick: handleEdit,
                },
                { type: 'divider' as const },
                {
                  key: 'delete',
                  danger: true,
                  icon: <Trash2 size={14} aria-hidden />,
                  label: t('taskTimeLogTab.delete', { defaultValue: 'Delete' }),
                  onClick: () =>
                    modal.confirm({
                      title: t('taskTimeLogTab.confirmDelete', {
                        defaultValue: 'Are you sure you want to delete this time log?',
                      }),
                      okText: t('taskTimeLogTab.delete', { defaultValue: 'Delete' }),
                      okButtonProps: { danger: true },
                      cancelText: t('taskTimeLogTab.confirmDeleteNo', { defaultValue: 'No' }),
                      onOk: handleDeleteTimeLog,
                    }),
                },
              ],
            }}
          >
            <button
              type="button"
              className="time-log-row__more"
              aria-label={t('taskTimeLogTab.moreActions', { defaultValue: 'More actions' })}
            >
              <MoreHorizontal size={16} aria-hidden />
            </button>
          </Dropdown>
        )}
      </div>
    );
  }

  const renderActionButtons = () => {
    if (!canManageLog) return null;

    return (
      <Space size={8}>
        <Button
          type="link"
          onClick={handleEdit}
          style={{ padding: '0', height: 'auto', fontSize: '14px' }}
          aria-label={t('taskTimeLogTab.edit', { defaultValue: 'Edit' })}
        >
          {t('taskTimeLogTab.edit', { defaultValue: 'Edit' })}
        </Button>
        <Popconfirm
          title={t('taskTimeLogTab.confirmDelete', {
            defaultValue: 'Are you sure you want to delete this time log?',
          })}
          onConfirm={handleDeleteTimeLog}
          okText={t('taskTimeLogTab.confirmDeleteYes', { defaultValue: 'Yes' })}
          cancelText={t('taskTimeLogTab.confirmDeleteNo', { defaultValue: 'No' })}
        >
          <Button
            type="link"
            style={{ padding: '0', height: 'auto', fontSize: '14px' }}
            aria-label={t('taskTimeLogTab.delete', { defaultValue: 'Delete' })}
          >
            {t('taskTimeLogTab.delete', { defaultValue: 'Delete' })}
          </Button>
        </Popconfirm>
      </Space>
    );
  };

  return (
    <div className="time-log-item">
      <Flex vertical gap={8}>
        <Flex align="start" gap={12}>
          <SingleAvatar avatarUrl={avatar_url} name={user_name} />
          <Flex vertical style={{ flex: 1 }}>
            <Flex justify="space-between" align="start">
              <Flex vertical>
                <Typography.Text>
                  <Typography.Text strong>{user_name}</Typography.Text> logged{' '}
                  <Typography.Text strong>{time_spent_text}</Typography.Text>{' '}
                  {renderLoggedByTimer()} {calculateTimeGap(created_at || '')}
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {formatLogTimeline(log.start_time || created_at, log.end_time, currentSession?.timezone_name)}
                </Typography.Text>
              </Flex>
              {renderActionButtons()}
            </Flex>

            {description && (
              <Typography.Text style={{ marginTop: 8, display: 'block' }}>
                {description}
              </Typography.Text>
            )}
          </Flex>
        </Flex>
        <Divider style={{ margin: '8px 0' }} />
      </Flex>
    </div>
  );
};

export default TimeLogItem;
