import { Params } from 'react-router-dom';
import { ITeamInvites } from '../teams/team.type';

export interface IWorklenzNotification {
  id: string;
  team: string;
  team_id: string;
  message: string;
  message_key?: string;
  message_params?: Record<string, any>;
  notification_type_key?: string;
  project?: string;
  color?: string;
  url?: string;
  project_id?: string;
  task_id?: string;
  comment_id?: string;
  params?: Params;
  created_at?: string;
  release_id?: string;
  /** Read state from the API; absent on live socket notifications. */
  read?: boolean;
}

export interface ITeamInvitationViewModel extends ITeamInvites {
  accepting?: boolean;
  joining?: boolean;
}

/** Serialized PushSubscription (PushSubscription.toJSON()) sent to the backend. */
export interface IPushSubscriptionJSON {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface IPushPublicKey {
  enabled: boolean;
  public_key: string | null;
}

export declare type NotificationsDataModel = Array<{
  type: 'invitation' | 'notification';
  data: ITeamInvitationViewModel | IWorklenzNotification;
}>;
