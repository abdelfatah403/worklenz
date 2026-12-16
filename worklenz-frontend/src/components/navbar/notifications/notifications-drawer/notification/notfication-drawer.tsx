import {
  Badge,
  BellOutlined,
  Button,
  CheckOutlined,
  CloseOutlined,
  Drawer,
  Empty,
  Flex,
  SettingOutlined,
  Skeleton,
  Tabs,
  Tooltip,
  Typography,
  theme,
} from '@/shared/antd-imports';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import useEmblaCarousel from 'embla-carousel-react';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  fetchInvitations,
  fetchNotifications,
  setNotificationType,
  toggleDrawer,
  fetchUnreadCount,
} from '@/features/navbar/notificationSlice';
import { setTargetCommentId } from '@/features/task-drawer/task-drawer.slice';

import {
  NOTIFICATION_OPTION_ALL,
  NOTIFICATION_OPTION_READ,
  NOTIFICATION_OPTION_UNREAD,
} from '@/shared/constants';
import { useTranslation } from 'react-i18next';
import { SocketEvents } from '@/shared/socket-events';
import { IWorklenzNotification } from '@/types/notifications/notifications.types';
import { useSocket } from '@/socket/socketContext';
import { ITeamInvitationViewModel } from '@/types/notifications/notifications.types';
import logger from '@/utils/errorLogger';
import NotificationItem, { NotificationKind, getNotificationKind } from './notification-item';
import InvitationItem from './invitation-item';
import { fetchReleaseById } from '@/features/whats-new/whatsNewSlice';
import { notificationsApiService } from '@/api/notifications/notifications.api.service';
import { profileSettingsApiService } from '@/api/settings/profile/profile-settings.api.service';
import { INotificationSettings } from '@/types/settings/notifications.types';
import { toQueryString } from '@/utils/toQueryString';
import { showNotification } from './push-notification-template';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { teamsApiService } from '@/api/teams/teams.api.service';
import { verifyAuthentication } from '@/features/auth/authSlice';
import { getUserSession } from '@/utils/session-helper';
import { setUser } from '@/features/user/userSlice';
import { useNavigate } from 'react-router-dom';
import { createAuthService } from '@/services/auth/auth.service';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { shouldShowAppSumoPromo } from '@/utils/subscription-utils';
import { APPSUMO_PROMO_PRICING } from '@/config/appsumo-promo.config';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { MixpanelBillingEvents } from '@/types/mixpanel-events.types';
import { stripHtmlTags } from '@/utils/sanitizeInput';
import { renderNotificationMessage } from '@/utils/notification-message-renderer';
import { AppSumoUpgradeModal } from '@/components/appsumo-popup/AppSumoUpgradeModal';
import { hasActivePushSubscription, syncPushSubscription } from '@/utils/push-notifications';
import { initNotificationSound, playNotificationSound } from '@/utils/notification-sound';

const PROJECT_CHAT_NOTIFICATION_TYPES = new Set(['PROJECT_COMMENT_MENTION', 'PROJECT_COMMENT_ADDED']);

/**
 * Notifications loaded from the API carry no `url` (only live socket ones and
 * Client Portal deep links do), so derive the same target the backend sends live.
 */
const resolveNotificationUrl = (notification: IWorklenzNotification): string | null => {
  if (notification.url) return notification.url;
  if (!notification.project_id) return null;
  if (PROJECT_CHAT_NOTIFICATION_TYPES.has(notification.notification_type_key || '')) {
    return `/worklenz/home/inbox${toQueryString({ project: notification.project_id, comment: notification.comment_id })}`;
  }
  return `/worklenz/projects/${notification.project_id}`;
};


/** Private chat alerts are not stored in the bell, and the inbox itself already shows the message. */
const INBOX_PATH = '/worklenz/home/inbox';
const isTeamChatAlert = (url?: string | null) => !!url?.includes(`${INBOX_PATH}?chat=`);
const isShownInOpenInbox = (url?: string | null) =>
  isTeamChatAlert(url) && window.location.pathname.startsWith(INBOX_PATH);

const HTML_TAG_REGEXP = /<[^>]*>/g;

type NotificationTypeFilter = 'all' | 'mention' | 'comment' | 'task' | 'project' | 'client';

const KIND_TO_FILTER: Record<NotificationKind, NotificationTypeFilter | null> = {
  mention: 'mention',
  comment: 'comment',
  task: 'task',
  deadline: 'task',
  project: 'project',
  team: 'project',
  client: 'client',
  release: null,
  other: null,
};

// Notification artwork lives in /public. The badge is the monochrome glyph Android
// uses for the small status-bar icon (a full-colour icon renders as a white box).
const NOTIFICATION_ICON = '/notification-icon.png';
const NOTIFICATION_BADGE = '/notification-badge.png';

const NotificationDrawer = () => {
  const { token } = theme.useToken();
  const { isDrawerOpen, notificationType, notifications, invitations, unreadNotificationsCount } =
    useAppSelector(state => state.notificationReducer);
  const billingInfo = useAppSelector(state => state.adminCenterReducer.billingInfo);
  const dispatch = useAppDispatch();
  const { t } = useTranslation('navbar');
  const { t: tNotifications } = useTranslation('notifications');
  const { t: tAppSumo } = useTranslation('appsumo');
  const { trackMixpanelEvent } = useMixpanelTracking();
  const { socket, connected } = useSocket();
  const [notificationsSettings, setNotificationsSettings] = useState<INotificationSettings>({});
  const [showBrowserPush, setShowBrowserPush] = useState(false);
  const [isAppSumoModalOpen, setIsAppSumoModalOpen] = useState(false);

  // The socket listeners are registered once, so they close over the first render.
  // Keep the settings in a ref to read the live value inside those callbacks.
  const notificationsSettingsRef = useRef<INotificationSettings>({});
  useEffect(() => {
    notificationsSettingsRef.current = notificationsSettings;
  }, [notificationsSettings]);

  // Key of the last alert shown in the page, used to drop the duplicate that
  // Socket.IO and Web Push each deliver for the same event.
  const lastInAppAlertRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });

  // Type chips narrow the list client-side; "Client activity" (Client Portal rows) is for Owners and Admins.
  const [typeFilter, setTypeFilter] = useState<NotificationTypeFilter>('all');
  // The chip row overflows at the drawer width; Embla gives it mouse drag on desktop as well as touch.
  const [chipsViewportRef] = useEmblaCarousel({
    align: 'start',
    containScroll: 'trimSnaps',
    dragFree: true,
    skipSnaps: true,
  });
  const visibleNotifications = useMemo(
    () =>
      (notifications ?? []).filter(
        item => typeFilter === 'all' || KIND_TO_FILTER[getNotificationKind(item)] === typeFilter
      ),
    [notifications, typeFilter]
  );
  const [isLoading, setIsLoading] = useState(false);

  const isPushEnabled = () => {
    return notificationsSettings.popup_notifications_enabled && showBrowserPush;
  };

  const navigate = useNavigate();
  const authService = createAuthService(navigate);

  const createPush = (message: string, title: string, teamId: string | null, url?: string) => {
    // When the browser has a push subscription the service worker shows this
    // message already (and also while the tab is closed), so showing a second
    // desktop notification here would duplicate it.
    if (hasActivePushSubscription()) return;

    if (Notification.permission === 'granted' && showBrowserPush) {
      const notification = new Notification(title, {
        body: stripHtmlTags(message),
        icon: NOTIFICATION_ICON,
        badge: NOTIFICATION_BADGE,
      });

      notification.onclick = async event => {
        if (url) {
          window.focus();

          if (teamId) {
            await teamsApiService.setActiveTeam(teamId);
          }

          window.location.href = url;
        }
      };
    }
  };

  /**
   * True when this alert has not already fired a moment ago. One real event can
   * reach the page twice - once over Socket.IO and once over Web Push - and the
   * user should see (and hear) it once.
   */
  const isFirstAlertFor = (key: string): boolean => {
    const now = Date.now();
    const previous = lastInAppAlertRef.current;

    if (previous.key === key && now - previous.at < 5000) return false;
    // The two channels word the same event slightly differently (HTML vs plain
    // text), so a tightly spaced alert is treated as the same event as well.
    if (now - previous.at < 1000) return false;

    lastInAppAlertRef.current = { key, at: now };
    return true;
  };

  /**
   * In-app alert (toast + chime) for an event that lands while the tab is visible.
   * When the tab is hidden the OS notification is the alert instead.
   */
  const showForegroundAlert = (notification: IWorklenzNotification, alertKey: string) => {
    if (notificationsSettingsRef.current.popup_notifications_enabled === false) return;
    if (document.visibilityState !== 'visible') return;
    if (isShownInOpenInbox(notification.url)) return;
    if (!isFirstAlertFor(alertKey)) return;

    showNotification(notification);
    playNotificationSound();
  };

  const alertKeyFor = (message: string | undefined, url: string | undefined) =>
    `${stripHtmlTags(message || '')}|${url || ''}`;

  const handleInvitationsUpdate = (data: ITeamInvitationViewModel[]) => {
    dispatch(fetchInvitations());
    dispatch(fetchUnreadCount()); // Fetch updated unread count
  };

  const handleNotificationsUpdate = async (notification: IWorklenzNotification) => {
    if (!isTeamChatAlert(notification.url)) {
      dispatch(fetchNotifications(notificationType));
      dispatch(fetchInvitations());
      dispatch(fetchUnreadCount()); // Fetch updated unread count
    }

    if (isPushEnabled()) {
      const title = notification.team ? `${decodeHtmlEntities(notification.team)} | Worklenz` : 'Worklenz';
      let url = notification.url;
      if (url && notification.params && Object.keys(notification.params).length) {
        const q = toQueryString(notification.params);
        url += q;
      }

      createPush(renderNotificationMessage(notification, tNotifications), title, notification.team_id, url);
    }

    // Show notification using the template
    showForegroundAlert(notification, alertKeyFor(notification.message, notification.url));
  };

  const handleTeamInvitationsUpdate = async (data: ITeamInvitationViewModel) => {
    const notification: IWorklenzNotification = {
      id: data.id || '',
      team: data.team_name || '',
      team_id: data.team_id || '',
      message: t('notificationsDrawer.teamInvitation', {
        teamName: data.team_name || 'a team',
        defaultValue: `You have been invited to join ${data.team_name || 'a team'}`,
      }),
    };

    if (isPushEnabled()) {
      createPush(
        notification.message,
        notification.team || 'Worklenz',
        notification.team_id || null
      );
    }

    // Show notification using the template
    showForegroundAlert(notification, alertKeyFor(notification.message, notification.url));
    dispatch(fetchInvitations());
    dispatch(fetchUnreadCount()); // Fetch updated unread count
  };

  const handleTeamMemberRemoved = async (data: { teamId: string; message: string; removedUserId?: string }) => {
    // Only show the removal notification if:
    // 1. If removedUserId is provided (new format), only show if current user is the removed one
    // 2. If removedUserId is not provided (old format for backward compatibility), show the notification
    // This ensures the removed user always sees the notification
    
    if (data.removedUserId !== undefined) {
      const profile = getUserSession();
      if (!profile || profile.id !== data.removedUserId) {
        return;
      }
    }

    const notification: IWorklenzNotification = {
      id: '',
      team: '',
      team_id: data.teamId,
      message: data.message,
    };

    if (isPushEnabled()) {
      createPush(notification.message, 'Worklenz', notification.team_id || null);
    }

    showNotification(notification);
    // Don't fetch invitations - this is a removal, not an invitation
    dispatch(fetchUnreadCount()); // Still update unread count
  };

  /**
   * Restores the browser-push state on mount. It deliberately does NOT prompt:
   * browsers block/ignore permission requests that are not tied to a user
   * gesture, so asking is left to the Settings toggle.
   */
  const syncBrowserPushState = () => {
    if (!('Notification' in window)) return;

    if (Notification.permission === 'granted') {
      setShowBrowserPush(true);
      void syncPushSubscription();
    }
  };

  const markNotificationAsRead = async (id: string) => {
    if (!id) return;

    const res = await notificationsApiService.updateNotification(id);
    if (res.done) {
      dispatch(fetchNotifications(notificationType));
      dispatch(fetchInvitations());
      dispatch(fetchUnreadCount()); // Fetch updated unread count
    }
  };

  const handleVerifyAuth = async () => {
    const result = await dispatch(verifyAuthentication()).unwrap();
    if (result.authenticated) {
      dispatch(setUser(result.user));
      authService.setCurrentSession(result.user);
    }
  };

  const goToUrl = async (event: React.MouseEvent, notification: IWorklenzNotification) => {
    event.preventDefault();
    event.stopPropagation();

    if (notification.release_id) {
      dispatch(toggleDrawer());
      dispatch(fetchReleaseById(notification.release_id));
      return;
    }

    const resolvedUrl = resolveNotificationUrl(notification);
    if (!resolvedUrl) return;

    dispatch(toggleDrawer());
    setIsLoading(true);
    try {
      const currentSession = getUserSession();

      // Resolve the comment ID to scroll to:
      // - new notifications have comment_id stored in DB
      // - old notifications fall back to fetching the latest comment for the task
      let resolvedCommentId: string | null = notification.comment_id || null;
      if (!resolvedCommentId && notification.task_id) {
        try {
          const res = await taskCommentsApiService.getByTaskId(notification.task_id);
          if (res.done && res.body?.length > 0) {
            const sorted = [...res.body].sort(
              (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
            );
            resolvedCommentId = sorted[0]?.id || null;
          }
        } catch {
          // non-fatal
        }
      }

      // Dispatch before navigate so it's in Redux before the drawer opens
      dispatch(setTargetCommentId(resolvedCommentId));

      // Build target URL (include comment param for URL sync)
      let targetUrl = resolvedUrl;
      if (notification.project && notification.task_id) {
        const qParams: Record<string, string | undefined> = {
          task: notification.params?.task || notification.task_id,
          tab: notification.params?.tab,
          comment: resolvedCommentId || undefined,
          from: notification.params?.from || 'notification',
        };
        targetUrl = `${notification.url}${toQueryString(qParams)}`;
      }

      // If different team, switch teams first then full reload
      if (currentSession?.team_id && notification.team_id && notification.team_id !== currentSession.team_id) {
        await teamsApiService.setActiveTeam(notification.team_id);
        await handleVerifyAuth();
        window.location.href = targetUrl;
      } else {
        navigate(targetUrl);
      }
    } catch (error) {
    } finally {
      setIsLoading(false);
    }
  };


  const fetchNotificationsSettings = async () => {
    try {
      setIsLoading(true);
      const res = await profileSettingsApiService.getNotificationSettings();
      if (res.done) {
        setNotificationsSettings(res.body);
      }
    } catch (error) {
      logger.error('Error fetching notifications settings', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleMarkAllAsRead = async () => {
    await notificationsApiService.readAllNotifications();
    dispatch(fetchNotifications(notificationType));
    dispatch(fetchInvitations());
    dispatch(fetchUnreadCount()); // Fetch updated unread count
  };

  useEffect(() => {
    socket?.on(SocketEvents.INVITATIONS_UPDATE.toString(), handleInvitationsUpdate);
    socket?.on(SocketEvents.NOTIFICATIONS_UPDATE.toString(), handleNotificationsUpdate);
    socket?.on(SocketEvents.TEAM_MEMBER_REMOVED.toString(), handleTeamMemberRemoved);
    fetchNotificationsSettings();
    syncBrowserPushState();
    initNotificationSound();
    dispatch(fetchUnreadCount()); // Initial fetch of unread count

    return () => {
      socket?.removeListener(SocketEvents.INVITATIONS_UPDATE.toString(), handleInvitationsUpdate);
      socket?.removeListener(
        SocketEvents.NOTIFICATIONS_UPDATE.toString(),
        handleNotificationsUpdate
      );
      socket?.removeListener(SocketEvents.TEAM_MEMBER_REMOVED.toString(), handleTeamMemberRemoved);
    };
  }, [socket, dispatch]);

  useEffect(() => {
    setIsLoading(true);
    dispatch(fetchInvitations());
    if (notificationType) {
      dispatch(fetchNotifications(notificationType)).finally(() => setIsLoading(false));
    }
    dispatch(fetchUnreadCount()); // Fetch unread count when notification type changes
  }, [notificationType, dispatch]);

  /**
   * Web Push also reaches the open tab. Some notifications never travel over
   * Socket.IO (cron jobs, other server processes, the test endpoint), so the
   * service worker relays every push to the focused page: the bell refreshes and
   * the user gets the same toast + chime as a socket-delivered notification.
   */
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const onServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; payload?: { title?: string; body?: string; url?: string } };
      if (!data || data.type !== 'PUSH_NOTIFICATION') return;

      const payload = data.payload || {};

      // The server already stored the bell row for this push.
      dispatch(fetchNotifications(notificationType));
      dispatch(fetchUnreadCount());

      const teamName = (payload.title || '').split(' | ')[0];
      const notification: IWorklenzNotification = {
        id: '',
        team: teamName && teamName !== 'Worklenz' ? teamName : '',
        team_id: '',
        message: payload.body || '',
        url: payload.url || '/',
      };

      showForegroundAlert(notification, alertKeyFor(notification.message, notification.url));
    };

    navigator.serviceWorker.addEventListener('message', onServiceWorkerMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onServiceWorkerMessage);
  }, [dispatch, notificationType]);

  const showAppSumoBanner =
    shouldShowAppSumoPromo(getUserSession(), billingInfo) && authService.isOwnerOrAdmin();

  const annualPrice = APPSUMO_PROMO_PRICING.annual.price;

  const handleAppSumoBannerClick = () => {
    trackMixpanelEvent(MixpanelBillingEvents.APPSUMO_PROMO_DRAWER_BANNER_CLICKED, {
      source_component: 'NotificationDrawer',
    });
    dispatch(toggleDrawer());
    setIsAppSumoModalOpen(true);
  };

  const groupedNotifications = useMemo(() => {
    const today = dayjs();
    const yesterday = today.subtract(1, 'day');
    const buckets: Record<'today' | 'yesterday' | 'earlier', IWorklenzNotification[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const item of visibleNotifications) {
      const at = item.created_at ? dayjs(item.created_at) : null;
      if (at?.isSame(today, 'day')) buckets.today.push(item);
      else if (at?.isSame(yesterday, 'day')) buckets.yesterday.push(item);
      else buckets.earlier.push(item);
    }
    return [
      { key: 'today', label: t('notificationsDrawer.today', { defaultValue: 'Today' }), items: buckets.today },
      { key: 'yesterday', label: t('notificationsDrawer.yesterday', { defaultValue: 'Yesterday' }), items: buckets.yesterday },
      { key: 'earlier', label: t('notificationsDrawer.earlier', { defaultValue: 'Earlier' }), items: buckets.earlier },
    ];
  }, [visibleNotifications, t]);

  const typeFilters: { key: NotificationTypeFilter; label: string }[] = [
    { key: 'all', label: t('notificationsDrawer.filterAll', { defaultValue: 'All' }) },
    { key: 'mention', label: t('notificationsDrawer.filterMentions', { defaultValue: 'Mentions' }) },
    { key: 'comment', label: t('notificationsDrawer.filterComments', { defaultValue: 'Comments' }) },
    { key: 'task', label: t('notificationsDrawer.filterTasks', { defaultValue: 'Tasks' }) },
    { key: 'project', label: t('notificationsDrawer.filterProjects', { defaultValue: 'Projects' }) },
    ...(authService.isOwnerOrAdmin()
      ? [{ key: 'client' as const, label: t('notificationsDrawer.clientActivity', { defaultValue: 'Client activity' }) }]
      : []),
  ];

  const isUnreadView = notificationType === NOTIFICATION_OPTION_UNREAD;
  const isReadView = notificationType === NOTIFICATION_OPTION_READ;
  const showInvitations = !isReadView && typeFilter === 'all' && (invitations?.length ?? 0) > 0;
  const hasRows = showInvitations || groupedNotifications.some(group => group.items.length > 0);
  const showSkeleton = isLoading && !hasRows;

  const openNotificationSettings = () => {
    dispatch(toggleDrawer());
    navigate('/worklenz/settings/notifications');
  };

  const listVars = {
    '--wl-notif-hover': token.colorFillTertiary,
    '--wl-notif-unread-bg': token.colorPrimaryBg,
    '--wl-notif-accent': token.colorPrimary,
    '--wl-notif-chip-border': token.colorBorderSecondary,
    '--wl-notif-chip-text': token.colorTextSecondary,
  } as React.CSSProperties;

  const settingsLabel = t('notificationsDrawer.settings', { defaultValue: 'Notification settings' });
  const closeLabel = t('notificationsDrawer.close', { defaultValue: 'Close' });

  const viewTabs = [
    { key: NOTIFICATION_OPTION_ALL, label: t('notificationsDrawer.filterAll', { defaultValue: 'All' }) },
    {
      key: NOTIFICATION_OPTION_UNREAD,
      label: (
        <span className="wl-notif-tab-label">
          {t('notificationsDrawer.unread', { defaultValue: 'Unread' })}
          {unreadNotificationsCount > 0 && (
            <span className="wl-notif-tab-count">{unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}</span>
          )}
        </span>
      ),
    },
    { key: NOTIFICATION_OPTION_READ, label: t('notificationsDrawer.read', { defaultValue: 'Read' }) },
  ];

  return (
    <>
    <Drawer
      title={
        <Flex align="center" gap={8}>
          <Typography.Text strong style={{ fontSize: 16 }}>
            {t('notificationsDrawer.title', { defaultValue: 'Notifications' })}
          </Typography.Text>
          {unreadNotificationsCount > 0 && <Badge count={unreadNotificationsCount} overflowCount={99} />}
        </Flex>
      }
      extra={
        <Flex align="center" gap={4}>
          {!isReadView && unreadNotificationsCount > 0 && (
            <Button type="text" size="small" icon={<CheckOutlined />} onClick={handleMarkAllAsRead}>
              {t('notificationsDrawer.markAllAsRead', { defaultValue: 'Mark all as read' })}
            </Button>
          )}
          <Tooltip title={settingsLabel}>
            <Button
              type="text"
              size="small"
              icon={<SettingOutlined />}
              aria-label={settingsLabel}
              onClick={openNotificationSettings}
            />
          </Tooltip>
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            aria-label={closeLabel}
            onClick={() => dispatch(toggleDrawer())}
          />
        </Flex>
      }
      closable={false}
      open={isDrawerOpen}
      onClose={() => dispatch(toggleDrawer())}
      width={420}
      styles={{
        body: { padding: '12px 12px 16px' },
        ...(showAppSumoBanner ? { footer: { padding: 8 } } : {}),
      }}
      footer={
        showAppSumoBanner ? (
          <div
            role="button"
            tabIndex={0}
            className="appsumo-drawer-banner"
            onClick={handleAppSumoBannerClick}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleAppSumoBannerClick();
              }
            }}
          >
            <div className="appsumo-drawer-banner__tag">
              {tAppSumo('popup.tag', { defaultValue: 'AppSumo member offer' })}
            </div>
            <div className="appsumo-drawer-banner__title">
              {tAppSumo('popup.titleHighlight', {
                defaultValue: 'Run your whole team on Business.',
              })}
            </div>
            <div className="appsumo-drawer-banner__price">
              {tAppSumo('popup.badgePercent', { defaultValue: '50%' })}{' '}
              {tAppSumo('popup.badgeOff', { defaultValue: 'OFF' })} — ${annualPrice}
              <span>
                {' '}
                {tAppSumo('popup.perUserMonth', { defaultValue: 'per active user / month' })}
              </span>
            </div>
            <div className="appsumo-drawer-banner__cta">
              {tAppSumo('popup.cta', { defaultValue: 'Upgrade to Business' })} →
            </div>
          </div>
        ) : undefined
      }
    >
      <div className="wl-notif-root" style={listVars}>
        <div className="wl-notif-toolbar">
          <Tabs
            className="wl-notif-tabs"
            size="small"
            activeKey={notificationType}
            items={viewTabs}
            onChange={key => dispatch(setNotificationType(key))}
          />
          <div className="wl-notif-chips" ref={chipsViewportRef}>
            <div className="wl-notif-chips__track" role="group">
              {typeFilters.map(filter => (
                <button
                  key={filter.key}
                  type="button"
                  className={`wl-notif-chip${typeFilter === filter.key ? ' wl-notif-chip--active' : ''}`}
                  aria-pressed={typeFilter === filter.key}
                  onClick={() => setTypeFilter(filter.key)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {showSkeleton && (
          <div className="wl-notif-group">
            {[0, 1, 2, 3].map(index => (
              <div key={index} className="wl-notif-skeleton">
                <Skeleton.Avatar active size={36} />
                <Skeleton active title={false} paragraph={{ rows: 2, width: ['90%', '55%'] }} />
              </div>
            ))}
          </div>
        )}

        {showInvitations && (
          <section className="wl-notif-group">
            <div className="wl-notif-group__title" style={{ color: token.colorTextTertiary }}>
              {t('notificationsDrawer.invitations', { defaultValue: 'Invitations' })}
            </div>
            <div className="wl-notif-list">
              {invitations.map(invitation => (
                <InvitationItem
                  key={invitation.id}
                  item={invitation}
                  isUnreadNotifications={!isReadView}
                  t={t}
                />
              ))}
            </div>
          </section>
        )}

        {groupedNotifications.map(
          group =>
            group.items.length > 0 && (
              <section key={group.key} className="wl-notif-group">
                <div className="wl-notif-group__title" style={{ color: token.colorTextTertiary }}>
                  {group.label}
                </div>
                <div className="wl-notif-list">
                  {group.items.map(notification => (
                    <NotificationItem
                      key={notification.id}
                      notification={notification}
                      isUnreadNotifications={!isReadView}
                      markNotificationAsRead={id => Promise.resolve(markNotificationAsRead(id))}
                      goToUrl={goToUrl}
                    />
                  ))}
                </div>
              </section>
            )
        )}

        {!showSkeleton && !hasRows && (
          <Empty
            image={<BellOutlined style={{ fontSize: 40, color: token.colorTextQuaternary }} />}
            styles={{ image: { height: 'auto', marginBottom: 8 } }}
            style={{ marginBlockStart: 48 }}
            description={
              <Flex vertical align="center" gap={2}>
                <Typography.Text strong>
                  {isUnreadView
                    ? t('notificationsDrawer.allCaughtUp', { defaultValue: "You're all caught up" })
                    : t('notificationsDrawer.noNotifications', { defaultValue: 'No notifications' })}
                </Typography.Text>
                {isUnreadView && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {t('notificationsDrawer.allCaughtUpHint', {
                      defaultValue: 'New mentions, comments and task updates will show up here.',
                    })}
                  </Typography.Text>
                )}
              </Flex>
            }
          />
        )}
      </div>
    </Drawer>

    <AppSumoUpgradeModal
      open={isAppSumoModalOpen}
      onClose={() => setIsAppSumoModalOpen(false)}
      sourceComponent="NotificationDrawer"
    />
    </>
  );
};

export default NotificationDrawer;
