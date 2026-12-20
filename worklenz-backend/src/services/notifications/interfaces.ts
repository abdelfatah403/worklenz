import type { NotificationKind } from "./notification-preferences";

export interface INotification {
  user_ids: string[];
  message: string;
}

export interface IReceiver {
  receiver_socket_id: string;
  /** Enables Web Push delivery; required for notifications to arrive with the app closed. */
  receiver_user_id?: string;
  team: string;
  team_id: string;
  message: string;
  message_key?: string;
  message_params?: Record<string, any>;
  notification_type_key?: string;
  project_id?: string;
  project?: string;
  project_color?: string;
  task_id?: string;
  comment_id?: string;
  /** Optional in-app deep link. When set it replaces the default project link. */
  url?: string;
  /** What repeated browser notifications collapse by, when there is no task or project (a chat). */
  tag?: string;
  /** What it is about, when the type alone doesn't say (see notification-preferences.ts). */
  kind?: NotificationKind;
}

export interface ICreateNotificationRequest {
  userId: string;
  teamId: string;
  socketId?: string;
  message: string;
  messageKey?: string;
  messageParams?: Record<string, any>;
  notificationTypeKey?: string;
  taskId: string | null;
  projectId: string | null;
  commentId?: string;
  /** Optional in-app deep link stored with the notification (e.g. a Client Portal approval). */
  url?: string;
}
