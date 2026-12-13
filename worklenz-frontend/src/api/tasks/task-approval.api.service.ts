import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import {
  ISetTaskApprovalRequest,
  ISetTaskApprovalResult,
  ITaskApprovalView,
} from '@/types/tasks/task-approval.types';

const rootUrl = `${API_BASE_URL}/tasks`;

export const taskApprovalApiService = {
  /** The approval of a task, the open-subtask count and what the current user may do. */
  getApproval: async (taskId: string): Promise<IServerResponse<ITaskApprovalView>> => {
    const response = await apiClient.get<IServerResponse<ITaskApprovalView>>(
      `${rootUrl}/${taskId}/approval`
    );
    return response.data;
  },

  /** Sets the approval; with `mark_done` also moves the task to a done status. */
  setApproval: async (
    taskId: string,
    body: ISetTaskApprovalRequest
  ): Promise<IServerResponse<ISetTaskApprovalResult>> => {
    const response = await apiClient.put<IServerResponse<ISetTaskApprovalResult>>(
      `${rootUrl}/${taskId}/approval`,
      body
    );
    return response.data;
  },
};
