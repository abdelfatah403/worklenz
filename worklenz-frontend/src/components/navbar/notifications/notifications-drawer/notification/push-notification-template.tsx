import { notification } from '@/shared/antd-imports';
import { IWorklenzNotification } from '@/types/notifications/notifications.types';
import { teamsApiService } from '@/api/teams/teams.api.service';
import { toQueryString } from '@/utils/toQueryString';
import { BankOutlined } from '@/shared/antd-imports';
import DOMPurify from 'dompurify';
import { useTranslation } from 'react-i18next';
import { decodeHtmlEntities } from '@/utils/html-entities';
import './push-notification-template.css';

const PushNotificationTemplate = ({
  notification: notificationData,
  total = 1,
}: {
  notification: IWorklenzNotification;
  /** How many messages of one chat this stands for; the last of them is shown. */
  total?: number;
}) => {
  const { t } = useTranslation('notifications');
  const handleClick = async () => {
    if (notificationData.url) {
      let url = notificationData.url;
      if (notificationData.params && Object.keys(notificationData.params).length) {
        const q = toQueryString(notificationData.params);
        url += q;
      }

      if (notificationData.team_id) {
        await teamsApiService.setActiveTeam(notificationData.team_id);
      }

      window.location.href = url;
    }
  };

  // Sanitize notification message to prevent XSS attacks
  // Allow only safe formatting tags (b, strong, i, em) and no attributes
  // Additional security options to prevent any XSS vectors
  const sanitizedMessage = DOMPurify.sanitize(notificationData.message, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em'],
    ALLOWED_ATTR: [],
    KEEP_CONTENT: true,
    ALLOW_DATA_ATTR: false,
    SAFE_FOR_TEMPLATES: true,
  });

  return (
    <div
      onClick={handleClick}
      className={`notification-content ${notificationData.url ? 'clickable' : ''}`}
      style={{
        cursor: notificationData.url ? 'pointer' : 'default',
        padding: '8px 0',
        borderRadius: '8px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          marginBottom: '8px',
          color: '#262626',
          fontSize: '14px',
          fontWeight: 500,
        }}
      >
        {notificationData.team && (
          <>
            <BankOutlined style={{ marginRight: '8px', color: '#1890ff' }} />
            {decodeHtmlEntities(notificationData.team)}
          </>
        )}
        {!notificationData.team && 'Worklenz'}
      </div>
      <div
        style={{
          color: '#595959',
          fontSize: '13px',
          lineHeight: '1.5',
          marginTop: '4px',
        }}
        dangerouslySetInnerHTML={{ __html: sanitizedMessage }}
      />
      {total > 1 && (
        <div className="notification-total">
          {t('newChatMessages', { defaultValue: 'New messages: {{total}}', total })}
        </div>
      )}
    </div>
  );
};

const POPUP_STYLE = {
  borderRadius: '8px',
  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
  padding: '12px 16px',
  minWidth: '300px',
  maxWidth: '400px',
};

/** Messages behind the pop-up that is open for a chat. */
const chatTotals = new Map<string, number>();

/**
 * One pop-up per chat: while it is open, a new message replaces the last one in it and counts up.
 * Returns true when the pop-up is a new one, which is when it deserves a sound.
 */
export const showChatNotification = (chatKey: string, notificationData: IWorklenzNotification): boolean => {
  const total = (chatTotals.get(chatKey) ?? 0) + 1;
  chatTotals.set(chatKey, total);
  notification.info({
    key: chatKey,
    message: null,
    description: <PushNotificationTemplate notification={notificationData} total={total} />,
    placement: 'topRight',
    duration: 5,
    style: POPUP_STYLE,
    onClose: () => chatTotals.delete(chatKey),
  });
  return total === 1;
};

let notificationQueue: IWorklenzNotification[] = [];
let isProcessing = false;

const processNotificationQueue = () => {
  if (isProcessing || notificationQueue.length === 0) return;

  isProcessing = true;
  const notificationData = notificationQueue.shift();

  if (notificationData) {
    notification.info({
      message: null,
      description: <PushNotificationTemplate notification={notificationData} />,
      placement: 'topRight',
      duration: 5,
      style: POPUP_STYLE,
      onClose: () => {
        isProcessing = false;
        processNotificationQueue();
      },
    });
  } else {
    isProcessing = false;
  }
};

export const showNotification = (notificationData: IWorklenzNotification) => {
  notificationQueue.push(notificationData);
  processNotificationQueue();
};
