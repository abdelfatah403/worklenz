import { IServerResponse } from '@/types/common.types';
import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IPhaseAssigneeCandidate, ITaskPhase } from '@/types/tasks/taskPhase.types';
import { toQueryString } from '@/utils/toQueryString';

const rootUrl = `${API_BASE_URL}/task-phases`;

export interface UpdateSortOrderBody {
  from_index: number;
  to_index: number;
  phases: ITaskPhase[];
  project_id: string;
}

export interface SprintSettings {
  auto_archive_on_sprint_complete: boolean;
  auto_start_complete_sprints: boolean;
}

export const phasesApiService = {
  addPhaseOption: async (projectId: string, name?: string) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const body = name ? { name } : {};
    const response = await apiClient.post<IServerResponse<ITaskPhase>>(`${rootUrl}${q}`, body);
    return response.data;
  },

  getPhasesByProjectId: async (projectId: string) => {
    const q = toQueryString({ id: projectId });
    const response = await apiClient.get<IServerResponse<ITaskPhase[]>>(`${rootUrl}${q}`);
    return response.data;
  },

  deletePhaseOption: async (phaseOptionId: string, projectId: string) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.delete<IServerResponse<ITaskPhase>>(
      `${rootUrl}/${phaseOptionId}${q}`
    );
    return response.data;
  },

  updatePhaseColor: async (projectId: string, body: ITaskPhase) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.put<IServerResponse<ITaskPhase>>(
      `${rootUrl}/change-color/${body.id}${q}`,
      body
    );
    return response.data;
  },

  updateNameOfPhase: async (phaseId: string, body: ITaskPhase, projectId: string) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.put<IServerResponse<ITaskPhase>>(
      `${rootUrl}/${phaseId}${q}`,
      body
    );
    return response.data;
  },

  updatePhaseOrder: async (projectId: string, body: UpdateSortOrderBody) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.put<IServerResponse<ITaskPhase[]>>(
      `${rootUrl}/update-sort-order${q}`,
      body
    );
    return response.data;
  },

  updateProjectPhaseLabel: async (projectId: string, phaseLabel: string) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.put<IServerResponse<ITaskPhase>>(
      `${rootUrl}/label/${projectId}${q}`,
      { name: phaseLabel }
    );
    return response.data;
  },

  /** Active, non-guest team members who can be assigned to the project's phases. */
  getAssigneeCandidates: async (projectId: string) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.get<IServerResponse<IPhaseAssigneeCandidate[]>>(
      `${rootUrl}/assignee-candidates${q}`
    );
    return response.data;
  },

  updateDefaultAssignee: async (
    phaseId: string,
    projectId: string,
    defaultAssigneeIdsOrId: string[] | string | null
  ) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const payload = Array.isArray(defaultAssigneeIdsOrId)
      ? {
          default_assignee_ids: defaultAssigneeIdsOrId,
          default_assignee_id: defaultAssigneeIdsOrId[0] ?? null,
        }
      : {
          default_assignee_ids: defaultAssigneeIdsOrId ? [defaultAssigneeIdsOrId] : [],
          default_assignee_id: defaultAssigneeIdsOrId,
        };
    const response = await apiClient.patch<IServerResponse<ITaskPhase>>(
      `${rootUrl}/${phaseId}/default-assignee${q}`,
      payload
    );
    return response.data;
  },

  /**
   * Sets (or, with null, clears) the owner of a phase. The owner is one of the phase's assignees;
   * `addAsAssignee` also accepts an eligible person who is not on the phase yet and adds them to it.
   */
  updatePhaseOwner: async (
    phaseId: string,
    projectId: string,
    ownerTeamMemberId: string | null,
    options: { addAsAssignee?: boolean } = {}
  ) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.patch<IServerResponse<ITaskPhase>>(
      `${rootUrl}/${phaseId}/owner${q}`,
      {
        owner_team_member_id: ownerTeamMemberId,
        ...(options.addAsAssignee ? { add_as_assignee: true } : {}),
      }
    );
    return response.data;
  },

  addPhaseOptionWithDates: async (
    projectId: string,
    payload: {
      name: string;
      start_date?: string | null;
      end_date?: string | null;
    }
  ) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.post<IServerResponse<ITaskPhase>>(`${rootUrl}${q}`, payload);
    return response.data;
  },

  updateSprintSettings: async (projectId: string, settings: Partial<SprintSettings>) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.put<IServerResponse<{ id: string } & SprintSettings>>(
      `${rootUrl}/sprint-settings/${projectId}${q}`,
      settings
    );
    return response.data;
  },

  startSprint: async (phaseId: string, projectId: string) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.post<IServerResponse<ITaskPhase>>(
      `${rootUrl}/${phaseId}/start${q}`,
      {}
    );
    return response.data;
  },

  completeSprint: async (
    phaseId: string,
    projectId: string,
    destinationPhaseId: string | null = null
  ) => {
    const q = toQueryString({ id: projectId, current_project_id: projectId });
    const response = await apiClient.post<
      IServerResponse<
        ITaskPhase & {
          archived_count?: number;
          moved_count?: number;
          destination_phase_id?: string | null;
          /** Next sprint started right away when the project auto-starts sprints. */
          started_sprint?: ITaskPhase | null;
        }
      >
    >(`${rootUrl}/${phaseId}/complete${q}`, {
      destination_phase_id: destinationPhaseId ?? 'backlog',
    });
    return response.data;
  },
};
