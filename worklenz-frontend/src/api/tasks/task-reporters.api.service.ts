import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import { ITaskReporter, ITaskReportersView } from '@/types/tasks/task-reporter.types';

const rootUrl = `${API_BASE_URL}/tasks`;

export const taskReportersApiService = {
  /** The reporters of a task and the project members who can be picked. */
  get: async (taskId: string): Promise<IServerResponse<ITaskReportersView>> => {
    const response = await apiClient.get<IServerResponse<ITaskReportersView>>(
      `${rootUrl}/${taskId}/reporters`
    );
    return response.data;
  },

  /** Both answer with the new list of reporters. */
  add: async (taskId: string, teamMemberId: string): Promise<IServerResponse<ITaskReporter[]>> => {
    const response = await apiClient.put<IServerResponse<ITaskReporter[]>>(
      `${rootUrl}/${taskId}/reporters/${teamMemberId}`,
      {}
    );
    return response.data;
  },

  remove: async (taskId: string, teamMemberId: string): Promise<IServerResponse<ITaskReporter[]>> => {
    const response = await apiClient.delete<IServerResponse<ITaskReporter[]>>(
      `${rootUrl}/${taskId}/reporters/${teamMemberId}`
    );
    return response.data;
  },
};
