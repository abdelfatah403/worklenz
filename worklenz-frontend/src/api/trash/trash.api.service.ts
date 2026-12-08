import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import { toQueryString } from '@/utils/toQueryString';
import {
  ITrashEmptyResult,
  ITrashListParams,
  ITrashListResponse,
  TrashItemType,
} from '@/types/trash/trash.types';

const rootUrl = `${API_BASE_URL}/trash`;

// The page shows its own translated messages, so the generic server-message toast is suppressed.
const SILENT = { headers: { 'X-Silent-Request': '1' } };

export const trashApiService = {
  async getTrash(params: ITrashListParams): Promise<IServerResponse<ITrashListResponse>> {
    const queryString = toQueryString({
      type: params.type || undefined,
      search: params.search?.trim() || undefined,
      page: params.page,
      size: params.size,
    });
    const response = await apiClient.get<IServerResponse<ITrashListResponse>>(
      `${rootUrl}${queryString}`,
      SILENT
    );
    return response.data;
  },

  async restore(type: TrashItemType, id: string): Promise<IServerResponse<{ type: string; id: string }>> {
    const response = await apiClient.put<IServerResponse<{ type: string; id: string }>>(
      `${rootUrl}/${type}/${id}/restore`,
      undefined,
      SILENT
    );
    return response.data;
  },

  async deletePermanently(type: TrashItemType, id: string): Promise<IServerResponse<{ type: string; id: string }>> {
    const response = await apiClient.delete<IServerResponse<{ type: string; id: string }>>(
      `${rootUrl}/${type}/${id}`,
      SILENT
    );
    return response.data;
  },

  async empty(): Promise<IServerResponse<ITrashEmptyResult>> {
    const response = await apiClient.delete<IServerResponse<ITrashEmptyResult>>(
      `${rootUrl}/empty`,
      SILENT
    );
    return response.data;
  },
};
