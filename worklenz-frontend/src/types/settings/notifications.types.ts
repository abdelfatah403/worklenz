/** "app": the bell, pop-ups and browser notifications. */
export type NotificationChannel = 'app' | 'email';

export type NotificationKind =
  | 'chatMentions'
  | 'chatDirect'
  | 'chatGroup'
  | 'chatProject'
  | 'taskAssigned'
  | 'taskComments'
  | 'taskMentions'
  | 'taskStatus'
  | 'taskReporter'
  | 'taskDeadlines'
  | 'projectMembership'
  | 'documentMentions'
  | 'clientActivity'
  | 'meetings'
  | 'todoReminders'
  | 'nudges';

/** Only what was switched off: anything missing is on. */
export type NotificationPreferences = Partial<
  Record<NotificationKind, Partial<Record<NotificationChannel, boolean>>>
>;

export interface INotificationSettings {
  preferences?: NotificationPreferences;
  email_notifications_enabled?: boolean;
  popup_notifications_enabled?: boolean;
  show_unread_items_count?: boolean;
  daily_digest_enabled?: boolean;
}

export interface IDigestPreferences {
  daily_enabled?: boolean;
  daily_send_time?: string;
  weekly_start_enabled?: boolean;
  weekly_start_send_time?: string;
  weekly_end_enabled?: boolean;
  weekly_end_send_time?: string;
}
