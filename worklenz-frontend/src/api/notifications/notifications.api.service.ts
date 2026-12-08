import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import { toQueryString } from '@/utils/toQueryString';

import { IMyTask } from '@/types/home/my-tasks.types';
import {
  IPushPublicKey,
  IPushSubscriptionJSON,
  IWorklenzNotification,
} from '@/types/notifications/notifications.types';

const rootUrl = `${API_BASE_URL}/notifications`;

export const notificationsApiService = {
  getNotifications: async (filter: string): Promise<IServerResponse<IWorklenzNotification[]>> => {
    const q = toQueryString({ filter });
    const response = await apiClient.get<IServerResponse<IWorklenzNotification[]>>(
      `${rootUrl}${q}`
    );
    return response.data;
  },

  updateNotification: async (id: string): Promise<IServerResponse<any>> => {
    const response = await apiClient.put<IServerResponse<any>>(`${rootUrl}/${id}`);
    return response.data;
  },

  readAllNotifications: async (): Promise<IServerResponse<any>> => {
    const response = await apiClient.put<IServerResponse<any>>(`${rootUrl}/read-all`);
    return response.data;
  },

  getUnreadCount: async (): Promise<IServerResponse<number>> => {
    const response = await apiClient.get<IServerResponse<number>>(`${rootUrl}/unread-count`);
    return response.data;
  },

  // ---- Web Push -----------------------------------------------------------------------------

  getPushPublicKey: async (): Promise<IServerResponse<IPushPublicKey>> => {
    const response = await apiClient.get<IServerResponse<IPushPublicKey>>(
      `${rootUrl}/push/public-key`
    );
    return response.data;
  },

  subscribePush: async (
    subscription: IPushSubscriptionJSON
  ): Promise<IServerResponse<{ subscribed: boolean }>> => {
    const response = await apiClient.post<IServerResponse<{ subscribed: boolean }>>(
      `${rootUrl}/push/subscribe`,
      { subscription }
    );
    return response.data;
  },

  unsubscribePush: async (
    endpoint: string
  ): Promise<IServerResponse<{ subscribed: boolean }>> => {
    const response = await apiClient.delete<IServerResponse<{ subscribed: boolean }>>(
      `${rootUrl}/push/unsubscribe`,
      { data: { endpoint } }
    );
    return response.data;
  },

  sendTestPush: async (): Promise<IServerResponse<{ sent: boolean }>> => {
    const response = await apiClient.post<IServerResponse<{ sent: boolean }>>(
      `${rootUrl}/push/test`
    );
    return response.data;
  },
};
