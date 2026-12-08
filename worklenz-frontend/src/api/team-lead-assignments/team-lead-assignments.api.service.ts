import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import {
  IAssignableProject,
  IAssignableTeamLead,
} from '@/types/team-lead-assignments/team-lead-assignments.types';

const rootUrl = `${API_BASE_URL}/team-lead-assignments`;

// The component shows its own translated messages, so the generic server-message toast is suppressed.
const SILENT = { headers: { 'X-Silent-Request': '1' } };

export const teamLeadAssignmentsApiService = {
  /** Every Team Lead of the team, with the ones assigned to this project flagged. */
  async getProjectTeamLeads(projectId: string): Promise<IServerResponse<IAssignableTeamLead[]>> {
    const response = await apiClient.get<IServerResponse<IAssignableTeamLead[]>>(
      `${rootUrl}/project/${projectId}`,
      SILENT
    );
    return response.data;
  },

  /** Makes exactly these Team Leads the assigned Team Leads of the project. */
  async setProjectTeamLeads(
    projectId: string,
    teamMemberIds: string[]
  ): Promise<IServerResponse<null>> {
    const response = await apiClient.put<IServerResponse<null>>(
      `${rootUrl}/project/${projectId}`,
      { team_member_ids: teamMemberIds },
      SILENT
    );
    return response.data;
  },

  /** Every project of the team, with the ones assigned to this Team Lead flagged. */
  async getTeamLeadProjects(teamMemberId: string): Promise<IServerResponse<IAssignableProject[]>> {
    const response = await apiClient.get<IServerResponse<IAssignableProject[]>>(
      `${rootUrl}/member/${teamMemberId}`,
      SILENT
    );
    return response.data;
  },

  /** Makes exactly these projects the assigned projects of the Team Lead. */
  async setTeamLeadProjects(
    teamMemberId: string,
    projectIds: string[]
  ): Promise<IServerResponse<null>> {
    const response = await apiClient.put<IServerResponse<null>>(
      `${rootUrl}/member/${teamMemberId}`,
      { project_ids: projectIds },
      SILENT
    );
    return response.data;
  },
};
