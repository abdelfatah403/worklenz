import { IServerResponse } from '@/types/common.types';
import apiClient from '../api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IAccessOverview, IViewAsSessionInfo } from '@/types/admin-center/access-overview.types';

const rootUrl = `${API_BASE_URL}/admin-center`;

export const accessOverviewApiService = {
  /** Owner/Admin only; computed live by the server on every call. */
  async getOverview(): Promise<IServerResponse<IAccessOverview>> {
    const response = await apiClient.get<IServerResponse<IAccessOverview>>(`${rootUrl}/access-overview`);
    return response.data;
  },

  async startViewAs(teamMemberId: string): Promise<IServerResponse<IViewAsSessionInfo>> {
    const response = await apiClient.post<IServerResponse<IViewAsSessionInfo>>(`${rootUrl}/view-as/start`, {
      team_member_id: teamMemberId,
    });
    return response.data;
  },

  async stopViewAs(): Promise<IServerResponse<{ active: false }>> {
    const response = await apiClient.post<IServerResponse<{ active: false }>>(`${rootUrl}/view-as/stop`, undefined, {
      headers: { 'X-Silent-Request': '1' },
    });
    return response.data;
  },
};
