import { IServerResponse } from '@/types/common.types';
import { IProjectAttachmentsViewModel } from '@/types/tasks/task-attachment-view-model';
import apiClient from '../api-client';
import { API_BASE_URL } from '@/shared/constants';
import { toQueryString } from '@/utils/toQueryString';
import config from '@/config/env';

const rootUrl = `${API_BASE_URL}/attachments`;

export const attachmentsApiService = {
  getTaskAttachments: async (
    taskId: string
  ): Promise<IServerResponse<IProjectAttachmentsViewModel>> => {
    const response = await apiClient.get<IServerResponse<IProjectAttachmentsViewModel>>(
      `${rootUrl}/tasks/${taskId}`
    );
    return response.data;
  },

  getProjectAttachments: async (
    projectId: string,
    index: number,
    size: number
  ): Promise<IServerResponse<IProjectAttachmentsViewModel>> => {
    const q = toQueryString({ index, size });
    const response = await apiClient.get<IServerResponse<IProjectAttachmentsViewModel>>(
      `${rootUrl}/project/${projectId}${q}`
    );
    return response.data;
  },

  downloadAttachment: async (
    id: string,
    filename: string
  ): Promise<IServerResponse<{ url: string; expires_in: number }>> => {
    const response = await apiClient.get<IServerResponse<{ url: string; expires_in: number }>>(
      `${rootUrl}/download?id=${id}&file=${encodeURIComponent(filename)}`
    );
    return response.data;
  },

  /**
   * Downloads every attachment of a task as one ZIP. The browser saves the file itself, so large
   * downloads go straight to disk and show the browser's own progress.
   */
  downloadAllTaskAttachments: (taskId: string): void => {
    const link = document.createElement('a');
    link.href = `${config.apiUrl}${rootUrl}/tasks/${taskId}/download-all`;
    link.download = '';
    document.body.appendChild(link);
    link.click();
    link.remove();
  },

  deleteAttachment: async (id: string): Promise<IServerResponse<string>> => {
    const response = await apiClient.delete<IServerResponse<string>>(`${rootUrl}/tasks/${id}`);
    return response.data;
  },
};
