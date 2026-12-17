import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';

export interface IWaymarkAccessMember {
  id: string;
  name: string;
  email: string;
}

export interface IWaymarkAccess {
  allowed: boolean;
  can_manage: boolean;
  members?: IWaymarkAccessMember[];
}

const boardsRoot = (projectId: string) => `${API_BASE_URL}/projects/${projectId}/waymark`;
const ACCESS_ROOT = `${API_BASE_URL}/waymark-access`;

/** Error the Waymark app understands: it reads `status` (409 means "someone else saved first"). */
export class WaymarkRequestError extends Error {
  status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

const projectWaymarkApiService = {
  /**
   * One request of the Waymark app (boards, canvas, search) for a project. The app runs in an iframe
   * of the same origin and sends its requests through here, so they use the session and CSRF token.
   */
  request: async (
    projectId: string,
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<unknown> => {
    try {
      const response = await apiClient.request<IServerResponse<unknown>>({
        url: `${boardsRoot(projectId)}${path}`,
        method,
        data: body,
        signal,
        // A file upload is multipart; the API client's default (JSON) would turn the form into JSON.
        ...(body instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : {}),
      });
      return response.data.body;
    } catch (error) {
      const failure = error as {
        response?: { status?: number; data?: { message?: string } };
        message?: string;
      };
      throw new WaymarkRequestError(
        failure.response?.data?.message || failure.message || 'The project request failed.',
        failure.response?.status
      );
    }
  },

  /** Address of a Waymark file (an image) of the project, for the browser to load directly. */
  mediaUrl: (projectId: string, path: string): string => `${boardsRoot(projectId)}${path}`,

  /** Stores the image(s) of a node: one image or the six faces of a cube, in order. */
  createPanorama: async (
    projectId: string,
    mode: string,
    images: Blob[],
    signal?: AbortSignal,
    names?: string[]
  ): Promise<{ id: string }> => {
    const form = new FormData();
    form.append('mode', mode);
    if (names) form.append('names', JSON.stringify(names));
    images.forEach((image, index) => form.append('images', image, `file-${index}`));
    return (await projectWaymarkApiService.request(projectId, 'POST', '/panoramas', form, signal)) as { id: string };
  },

  getAccess: async (): Promise<IServerResponse<IWaymarkAccess>> => {
    const response = await apiClient.get<IServerResponse<IWaymarkAccess>>(ACCESS_ROOT);
    return response.data;
  },

  setAccess: async (teamMemberIds: string[]): Promise<IServerResponse<{ team_member_ids: string[] }>> => {
    const response = await apiClient.put<IServerResponse<{ team_member_ids: string[] }>>(ACCESS_ROOT, {
      team_member_ids: teamMemberIds,
    });
    return response.data;
  },
};

export default projectWaymarkApiService;
