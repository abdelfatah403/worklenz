import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import type { ClipboardMode } from '@/features/clipboard/clipboard.slice';

export type PasteGroupType = 'status' | 'priority' | 'phase';

export interface IPasteTasksRequest {
  mode: ClipboardMode;
  task_ids: string[];
  target_project_id: string;
  target_phase_id?: string | null;
  target_group?: { type: PasteGroupType; id: string } | null;
}

export interface IPasteSkipped {
  assignees_removed: number;
  custom_columns_skipped: number;
  dependencies_removed: number;
  statuses_reset: number;
}

export interface IPasteTasksResult {
  mode: ClipboardMode;
  noop: boolean;
  task_ids: string[];
  count: number;
  total_count: number;
  attachments_copied: number;
  source_project_ids: string[];
  target_project_id: string;
  target_phase_id: string | null;
  skipped: IPasteSkipped;
  undo_token: string | null;
}

export interface IPastePhaseResult {
  mode: ClipboardMode;
  noop: boolean;
  phase_id: string;
  phase_name: string;
  renamed: boolean;
  phase_assignees_removed: number;
  tasks: IPasteTasksResult | null;
  source_project_id: string;
  target_project_id: string;
  undo_token: string | null;
}

export interface ICopyProjectOptions {
  tasks: boolean;
  phases: boolean;
  statuses: boolean;
  labels: boolean;
  custom_columns: boolean;
  members: boolean;
  phase_assignees: boolean;
  reference_board: boolean;
  waymark: boolean;
}

export interface ICopyProjectResult {
  id: string;
  name: string;
  tasks_copied: number;
  phases_copied: number;
  statuses_copied: number;
  custom_columns_copied: number;
  members_copied: number;
  reference_items_copied: number;
  waymark_boards_copied?: number;
  skipped: IPasteSkipped;
}

export interface ITaskValuesSnapshot {
  id: string;
  project_id: string;
  status_id: string;
  priority_id: string;
  phase_id: string | null;
  start_date: string | null;
  end_date: string | null;
  assignees: string[];
}

export type RestorableField = 'status_id' | 'priority_id' | 'phase_id' | 'start_date' | 'end_date' | 'assignees';

export interface IRestoreValuesRequest {
  project_id: string;
  tasks: Array<Partial<Omit<ITaskValuesSnapshot, 'project_id'>> & { id: string }>;
}

/**
 * These calls answer with a code the caller turns into a translated message, so the generic
 * "show the server message" toast of the API client is switched off for them.
 */
const silent = { headers: { 'X-Silent-Request': '1' } };

export const clipboardApiService = {
  pasteTasks: async (body: IPasteTasksRequest): Promise<IServerResponse<IPasteTasksResult>> =>
    (await apiClient.post(`${API_BASE_URL}/tasks/paste`, body, silent)).data,

  pastePhase: async (body: {
    mode: ClipboardMode;
    phase_id: string;
    target_project_id: string;
  }): Promise<IServerResponse<IPastePhaseResult>> =>
    (await apiClient.post(`${API_BASE_URL}/task-phases/paste`, body, silent)).data,

  undoPaste: async (token: string): Promise<IServerResponse<{ kind: string; count: number }>> =>
    (await apiClient.post(`${API_BASE_URL}/tasks/paste/undo`, { token }, silent)).data,

  undoBulkDelete: async (taskIds: string[]): Promise<IServerResponse<{ count: number }>> =>
    (await apiClient.post(`${API_BASE_URL}/tasks/bulk/undo-delete`, { task_ids: taskIds }, silent)).data,

  snapshotValues: async (taskIds: string[]): Promise<IServerResponse<ITaskValuesSnapshot[]>> =>
    (await apiClient.post(`${API_BASE_URL}/tasks/bulk/snapshot-values`, { task_ids: taskIds }, silent)).data,

  restoreValues: async (body: IRestoreValuesRequest): Promise<IServerResponse<{ count: number }>> =>
    (await apiClient.post(`${API_BASE_URL}/tasks/bulk/restore-values`, body, silent)).data,

  copyProject: async (
    projectId: string,
    body: { name: string; options: ICopyProjectOptions }
  ): Promise<IServerResponse<ICopyProjectResult>> =>
    (await apiClient.post(`${API_BASE_URL}/projects/${projectId}/copy`, body, silent)).data,

  moveProjectToCategory: async (
    projectId: string,
    categoryId: string | null
  ): Promise<IServerResponse<{ id: string; category_id: string | null; previous_category_id: string | null }>> =>
    (await apiClient.put(`${API_BASE_URL}/projects/${projectId}/category`, { category_id: categoryId }, silent)).data,
};
