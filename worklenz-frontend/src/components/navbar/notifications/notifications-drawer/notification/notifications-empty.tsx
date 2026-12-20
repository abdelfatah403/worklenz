import React from 'react';
import { AtSign, Bell, Check, MessageCircle, SquareCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './notifications-empty.css';

interface NotificationsEmptyProps {
  /** Nothing is waiting to be read, rather than nothing to list. */
  isCaughtUp: boolean;
  /** Opens the notifications that were read before. */
  onSeeEarlier: () => void;
}

/** What the notifications panel shows when its list is empty. */
export const NotificationsEmpty: React.FC<NotificationsEmptyProps> = ({ isCaughtUp, onSeeEarlier }) => {
  const { t } = useTranslation('navbar');
  return (
    <div className="notif-empty">
      <div className="notif-empty__art" aria-hidden>
        <span className="notif-empty__float is-mention">
          <AtSign size={17} />
        </span>
        <span className="notif-empty__float is-comment">
          <MessageCircle size={17} />
        </span>
        <span className="notif-empty__float is-task">
          <SquareCheck size={17} />
        </span>
        <span className="notif-empty__bell">
          <Bell size={34} strokeWidth={1.8} />
          {isCaughtUp && (
            <span className="notif-empty__check">
              <Check size={15} strokeWidth={3.2} />
            </span>
          )}
        </span>
      </div>
      <h3>
        {isCaughtUp
          ? t('notificationsDrawer.allCaughtUp', { defaultValue: "You're all caught up" })
          : t('notificationsDrawer.noNotifications', { defaultValue: 'No notifications' })}
      </h3>
      <p>
        {t('notificationsDrawer.allCaughtUpHint', {
          defaultValue: 'New mentions, comments and task updates will show up here.',
        })}
      </p>
      {isCaughtUp && (
        <button type="button" onClick={onSeeEarlier}>
          {t('notificationsDrawer.seeEarlier', { defaultValue: 'See earlier notifications' })}
        </button>
      )}
    </div>
  );
};
