import { IServerResponse } from '@/types/common.types';
import apiClient from '../api-client';
import { API_BASE_URL } from '@/shared/constants';
import {
  IAccessOverview,
  IAccessOverrideDetails,
  IAccessOverridePayload,
  IAccessOverrideProjectOption,
  IAccessOverrideTask,
  IViewAsSessionInfo,
} from '@/types/admin-center/access-overview.types';

const rootUrl = `${API_BASE_URL}/admin-center`;

export const accessOverviewApiService = {
  /** Owner/Admin only; computed live by the server on every call. */
  async getOverview(): Promise<IServerResponse<IAccessOverview>> {
    const response = await apiClient.get<IServerResponse<IAccessOverview>>(`${rootUrl}/access-overview`);
    return response.data;
  },

  /** Current access, override and grants of one person on one project (Edit drawer). */
  async getProjectAccess(
    teamMemberId: string,
    projectId: string
  ): Promise<IServerResponse<IAccessOverrideDetails>> {
    const response = await apiClient.get<IServerResponse<IAccessOverrideDetails>>(
      `${rootUrl}/access-overview/members/${encodeURIComponent(teamMemberId)}/projects/${encodeURIComponent(projectId)}`
    );
    return response.data;
  },

  /** Sets the access override (also "+ Add project"). */
  async setProjectAccess(
    teamMemberId: string,
    projectId: string,
    payload: IAccessOverridePayload
  ): Promise<IServerResponse<IAccessOverrideDetails>> {
    const response = await apiClient.put<IServerResponse<IAccessOverrideDetails>>(
      `${rootUrl}/access-overview/members/${encodeURIComponent(teamMemberId)}/projects/${encodeURIComponent(projectId)}`,
      payload
    );
    return response.data;
  },

  /** Back to Automatic (access from membership). */
  async resetProjectAccess(
    teamMemberId: string,
    projectId: string
  ): Promise<IServerResponse<IAccessOverrideDetails>> {
    const response = await apiClient.delete<IServerResponse<IAccessOverrideDetails>>(
      `${rootUrl}/access-overview/members/${encodeURIComponent(teamMemberId)}/projects/${encodeURIComponent(projectId)}`
    );
    return response.data;
  },

  /** Task picker: tasks of a project by name or key. */
  async searchProjectTasks(
    projectId: string,
    search: string,
    page = 1,
    size = 20
  ): Promise<IServerResponse<{ total: number; data: IAccessOverrideTask[] }>> {
    const response = await apiClient.get<IServerResponse<{ total: number; data: IAccessOverrideTask[] }>>(
      `${rootUrl}/access-overview/projects/${encodeURIComponent(projectId)}/tasks`,
      { params: { search, page, size } }
    );
    return response.data;
  },

  /** Project picker for "+ Add project". */
  async searchProjects(search: string): Promise<IServerResponse<IAccessOverrideProjectOption[]>> {
    const response = await apiClient.get<IServerResponse<IAccessOverrideProjectOption[]>>(
      `${rootUrl}/access-overview/projects`,
      { params: { search } }
    );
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
