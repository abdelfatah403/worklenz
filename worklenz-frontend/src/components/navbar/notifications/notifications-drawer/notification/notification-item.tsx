import React, { useState } from 'react';
import DOMPurify from 'dompurify';
import { useTranslation } from 'react-i18next';
import {
  BankOutlined,
  BellOutlined,
  Button,
  CheckOutlined,
  CheckSquareOutlined,
  ClockCircleOutlined,
  CommentOutlined,
  FolderOutlined,
  ProfileOutlined,
  RocketOutlined,
  ArrowRightOutlined,
  UserAddOutlined,
  TeamOutlined,
  Tooltip,
  theme,
} from '@/shared/antd-imports';
import { IWorklenzNotification } from '@/types/notifications/notifications.types';
import { fromNow } from '@/utils/dateUtils';
import { renderNotificationMessage } from '@/utils/notification-message-renderer';
import { decodeHtmlEntities } from '@/utils/html-entities';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import './notification-item.css';

export type NotificationKind =
  'mention' | 'comment' | 'task' | 'deadline' | 'project' | 'team' | 'release' | 'client' | 'other';

/** Classifies a notification for its badge icon and the drawer's type filter. */
export const getNotificationKind = (notification: IWorklenzNotification): NotificationKind => {
  if (notification.release_id) return 'release';
  const type = notification.notification_type_key || '';
  const key = (notification.message_key || '').replace(/^notifications\./, '');
  if (type.includes('MENTION') || key.startsWith('mentionedIn')) return 'mention';
  if (type.startsWith('CLIENT_PORTAL_')) return 'client';
  if (type.includes('COMMENT') || key === 'commentAdded') return 'comment';
  if (type.startsWith('TASK_DEADLINE') || key.startsWith('deadline')) return 'deadline';
  if (type === 'PHASE_TASK_ASSIGNED' || key.startsWith('task')) return 'task';
  if (type.startsWith('PROJECT_MEMBER') || key.endsWith('Project')) return 'project';
  if (
    type.startsWith('TEAM_MEMBER') ||
    key.endsWith('Team') ||
    key === 'teamOwnershipChanged' ||
    key === 'orgSwapped'
  ) {
    return 'team';
  }
  return 'other';
};

const LEGACY_PREFIXES = /^(what's new|task assigned|deadline|due today)/i;

/** The person who triggered the notification, for the avatar. Empty when it is a system notice. */
const getActorName = (notification: IWorklenzNotification): string => {
  const params = notification.message_params || {};
  const fromParams = params.user || params.reporter;
  if (typeof fromParams === 'string' && fromParams.trim()) return decodeHtmlEntities(fromParams);
  const match = (notification.message || '').match(/^<(?:b|strong)>(.+?)<\/(?:b|strong)>/);
  if (match && !LEGACY_PREFIXES.test(match[1])) return decodeHtmlEntities(match[1]);
  return '';
};

const KIND_ICONS: Record<NotificationKind, React.ReactNode> = {
  mention: '@',
  comment: <CommentOutlined />,
  task: <CheckSquareOutlined />,
  deadline: <ClockCircleOutlined />,
  project: <FolderOutlined />,
  team: <TeamOutlined />,
  release: <RocketOutlined />,
  client: <ProfileOutlined />,
  other: <BellOutlined />,
};

/** A clearer badge for some task notifications (they still filter as tasks). */
const getKindIcon = (notification: IWorklenzNotification, kind: NotificationKind): React.ReactNode => {
  if (notification.notification_type_key === 'TASK_REPORTER_ADDED') return <UserAddOutlined />;
  if (notification.notification_type_key === 'TASK_STATUS_CHANGED') return <ArrowRightOutlined />;
  return KIND_ICONS[kind];
};

interface NotificationItemProps {
  notification: IWorklenzNotification;
  isUnreadNotifications?: boolean;
  markNotificationAsRead?: (id: string) => Promise<void>;
  goToUrl?: (e: React.MouseEvent, notification: IWorklenzNotification) => Promise<void>;
}

const NotificationItem = ({
  notification,
  isUnreadNotifications = true,
  markNotificationAsRead,
  goToUrl,
}: NotificationItemProps) => {
  const { token } = theme.useToken();
  const { t } = useTranslation('navbar');
  const { t: tNotifications } = useTranslation('notifications');
  const [isMarkedRead, setIsMarkedRead] = useState(false);

  const kind = getNotificationKind(notification);
  const actorName = getActorName(notification);
  const clickable = Boolean(notification.url || notification.release_id || notification.project_id);
  // The "All" view mixes read states, so the row's own flag wins when the API sent one.
  const unread =
    !isMarkedRead &&
    (notification.read === undefined ? isUnreadNotifications : !notification.read) &&
    Boolean(markNotificationAsRead);

  const badgeColors: Record<NotificationKind, string> = {
    mention: token.colorPrimary,
    comment: token.colorInfo,
    task: token.colorSuccess,
    deadline: token.colorWarning,
    project: token.colorTextTertiary,
    team: token.colorTextTertiary,
    release: token.colorPrimary,
    client: token.colorInfo,
    other: token.colorTextTertiary,
  };

  const handleNotificationClick = async (e: React.MouseEvent) => {
    await goToUrl?.(e, notification);
    await markNotificationAsRead?.(notification.id);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!clickable || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    void handleNotificationClick(e as unknown as React.MouseEvent);
  };

  const handleMarkAsRead = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!notification.id) return;
    // Shown as read at once; the list catches up when the server answers.
    setIsMarkedRead(true);
    try {
      await markNotificationAsRead?.(notification.id);
    } catch {
      setIsMarkedRead(false);
    }
  };

  const notificationMessage = renderNotificationMessage(notification, tNotifications);

  // What's New release notifications are app-wide, not team-scoped, even though
  // the row stores the user's current team_id.
  const showTeamName = Boolean(notification.team) && !notification.release_id;
  const markAsReadLabel = t('notificationsDrawer.markAsRead', { defaultValue: 'Mark as read' });

  return (
    <div
      className={[
        'wl-notif-row',
        unread ? 'wl-notif-row--unread' : '',
        clickable ? 'wl-notif-row--clickable' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={handleNotificationClick}
      onKeyDown={handleKeyDown}
    >
      <div className="wl-notif-row__avatar">
        {actorName ? (
          <SingleAvatar name={actorName} size={36} marginRight={0} />
        ) : (
          <span
            className="wl-notif-row__avatar-fallback"
            style={{ background: token.colorFillSecondary, color: token.colorTextSecondary }}
          >
            {KIND_ICONS[kind]}
          </span>
        )}
        <span
          className="wl-notif-row__badge"
          style={{ background: badgeColors[kind], borderColor: token.colorBgElevated }}
        >
          {getKindIcon(notification, kind)}
        </span>
      </div>

      <div className="wl-notif-row__body">
        <div
          className="wl-notif-row__message"
          style={{ color: token.colorText }}
          dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(notificationMessage) }}
        />
        <div className="wl-notif-row__meta" style={{ color: token.colorTextTertiary }}>
          {notification.project && (
            <span className="wl-notif-row__project">
              <span
                className="wl-notif-row__project-dot"
                style={{ background: notification.color || token.colorTextQuaternary }}
              />
              <span className="wl-notif-row__meta-text">
                {decodeHtmlEntities(notification.project)}
              </span>
            </span>
          )}
          {showTeamName && (
            <span className="wl-notif-row__team">
              <BankOutlined />
              <span className="wl-notif-row__meta-text">
                {decodeHtmlEntities(notification.team)}
              </span>
            </span>
          )}
          {notification.created_at && (
            <span className="wl-notif-row__time">{fromNow(notification.created_at)}</span>
          )}
        </div>
      </div>

      {unread && (
        <>
          <span className="wl-notif-row__action">
            <Tooltip title={markAsReadLabel}>
              <Button
                type="text"
                size="small"
                shape="circle"
                icon={<CheckOutlined />}
                aria-label={markAsReadLabel}
                onClick={handleMarkAsRead}
              />
            </Tooltip>
          </span>
          <span className="wl-notif-row__dot" style={{ background: token.colorPrimary }} />
        </>
      )}
    </div>
  );
};

export default NotificationItem;
