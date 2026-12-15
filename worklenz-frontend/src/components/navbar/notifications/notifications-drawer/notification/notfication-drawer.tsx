import {
  Checkbox,
  Drawer,
  Empty,
  Segmented,
  Typography,
  Spin,
  Button,
  Flex,
  theme,
} from '@/shared/antd-imports';
import { useEffect, useRef, useState } from 'react';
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

import { NOTIFICATION_OPTION_READ, NOTIFICATION_OPTION_UNREAD } from '@/shared/constants';
import { useTranslation } from 'react-i18next';
import { SocketEvents } from '@/shared/socket-events';
import { IWorklenzNotification } from '@/types/notifications/notifications.types';
import { useSocket } from '@/socket/socketContext';
import { ITeamInvitationViewModel } from '@/types/notifications/notifications.types';
import logger from '@/utils/errorLogger';
import NotificationItem from './notification-item';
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


const HTML_TAG_REGEXP = /<[^>]*>/g;

// Notification artwork lives in /public. The badge is the monochrome glyph Android
// uses for the small status-bar icon (a full-colour icon renders as a white box).
const NOTIFICATION_ICON = '/notification-icon.png';
const NOTIFICATION_BADGE = '/notification-badge.png';

const NotificationDrawer = () => {
  const { token } = theme.useToken();
  const { isDrawerOpen, notificationType, notifications, invitations } = useAppSelector(
    state => state.notificationReducer
  );
  const billingInfo = useAppSelector(state => state.adminCenterReducer.billingInfo);
  const dispatch = useAppDispatch();
  const { t } = useTranslation('navbar');
  const { t: tNotifications } = useTranslation('notifications');
  const { t: tAppSumo } = useTranslation('appsumo');
  const { trackMixpanelEvent } = useMixpanelTracking();
  const { socket, connected } = useSocket();
  const [notificationsSettings, setNotificationsSettings] = useState<INotificationSettings>({});
  const [showBrowserPush, setShowBrowserPush] = useState(false);
  const [isMarkAllHovered, setIsMarkAllHovered] = useState(false);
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

  const isDarkMode =
    token.colorBgContainer === '#141414' ||
    token.colorBgContainer.includes('dark') ||
    document.documentElement.getAttribute('data-theme') === 'dark';

  // Client Portal activity ("Client activity") is mixed into the same bell; Owners and Admins can narrow to it.
  const [clientActivityOnly, setClientActivityOnly] = useState(false);
  const visibleNotifications = clientActivityOnly
    ? (notifications ?? []).filter(item => item.notification_type_key?.startsWith('CLIENT_PORTAL_'))
    : notifications;
  const notificationCount = visibleNotifications?.length || 0;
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
    dispatch(fetchNotifications(notificationType));
    dispatch(fetchInvitations());
    dispatch(fetchUnreadCount()); // Fetch updated unread count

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

  // Determine hover color based on theme
  const getMarkAllHoverColor = () => {
    return isDarkMode ? '#69b1ff' : '#1677ff';
  };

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

  return (
    <>
    <Drawer
      title={
        <Typography.Text style={{ fontWeight: 500, fontSize: 16 }}>
          {notificationType === NOTIFICATION_OPTION_READ
            ? t('notificationsDrawer.read', { defaultValue: 'Read' })
            : t('notificationsDrawer.unread', { defaultValue: 'Unread' })}{' '}
          ({notificationCount})
        </Typography.Text>
      }
      open={isDrawerOpen}
      onClose={() => dispatch(toggleDrawer())}
      width={400}
      styles={showAppSumoBanner ? { footer: { padding: 8 } } : undefined}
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
      <Flex justify="space-between" align="center">
        <Segmented<string>
          options={[
            { label: t('notificationsDrawer.unread', { defaultValue: 'Unread' }), value: NOTIFICATION_OPTION_UNREAD },
            { label: t('notificationsDrawer.read', { defaultValue: 'Read' }), value: NOTIFICATION_OPTION_READ },
          ]}
          defaultValue={NOTIFICATION_OPTION_UNREAD}
          onChange={(value: string) => {
            dispatch(setNotificationType(value));
          }}
        />

        {notificationType === NOTIFICATION_OPTION_UNREAD && (
          <Button
            type="link"
            onClick={handleMarkAllAsRead}
            onMouseEnter={() => setIsMarkAllHovered(true)}
            onMouseLeave={() => setIsMarkAllHovered(false)}
            style={{
              color: isMarkAllHovered ? getMarkAllHoverColor() : 'var(--ant-primary-color)',
              transition: 'color 0.3s ease',
            }}
          >
            {t('notificationsDrawer.markAsRead', { defaultValue: 'Mark all as read' })}
          </Button>
        )}
      </Flex>

      {authService.isOwnerOrAdmin() && (
        <Checkbox
          checked={clientActivityOnly}
          onChange={event => setClientActivityOnly(event.target.checked)}
          style={{ marginTop: 12 }}
        >
          {t('notificationsDrawer.clientActivity', { defaultValue: 'Client activity' })}
        </Checkbox>
      )}

      {isLoading && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 40 }}>
          <Spin />
        </div>
      )}
      {invitations && invitations.length > 0 && notificationType === NOTIFICATION_OPTION_UNREAD ? (
        <div className="notification-list mt-3">
          {invitations.map(invitation => (
            <InvitationItem
              key={invitation.id}
              item={invitation}
              isUnreadNotifications={notificationType === NOTIFICATION_OPTION_UNREAD}
              t={t}
            />
          ))}
        </div>
      ) : null}
      {visibleNotifications && visibleNotifications.length > 0 ? (
        <div className="notification-list mt-3">
          {visibleNotifications.map(notification => (
            <NotificationItem
              key={notification.id}
              notification={notification}
              isUnreadNotifications={notificationType === NOTIFICATION_OPTION_UNREAD}
              markNotificationAsRead={id => Promise.resolve(markNotificationAsRead(id))}
              goToUrl={goToUrl}
            />
          ))}
        </div>
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('notificationsDrawer.noNotifications', { defaultValue: 'No notifications' })}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            marginBlockStart: 32,
          }}
        />
      )}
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
