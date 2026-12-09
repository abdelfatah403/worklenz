import apiClient from '@api/api-client';
import config from '@/config/env';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import {
  IReferenceBoard,
  IReferenceComment,
  IReferenceItem,
  IReferenceItemPatch,
} from '@/types/project/reference-board.types';

const root = (projectId: string) => `${API_BASE_URL}/projects/${projectId}/reference-board`;

const projectReferenceBoardApiService = {
  get: async (projectId: string): Promise<IServerResponse<IReferenceBoard>> => {
    const response = await apiClient.get<IServerResponse<IReferenceBoard>>(root(projectId));
    return response.data;
  },

  createItems: async (
    projectId: string,
    items: IReferenceItem[]
  ): Promise<IServerResponse<IReferenceItem[]>> => {
    const response = await apiClient.post<IServerResponse<IReferenceItem[]>>(
      `${root(projectId)}/items`,
      { items }
    );
    return response.data;
  },

  updateItems: async (
    projectId: string,
    items: IReferenceItemPatch[]
  ): Promise<IServerResponse<{ updated: number }>> => {
    const response = await apiClient.put<IServerResponse<{ updated: number }>>(
      `${root(projectId)}/items`,
      { items }
    );
    return response.data;
  },

  deleteItems: async (
    projectId: string,
    ids: string[]
  ): Promise<IServerResponse<{ deleted: number }>> => {
    const response = await apiClient.post<IServerResponse<{ deleted: number }>>(
      `${root(projectId)}/items/delete`,
      { ids }
    );
    return response.data;
  },

  uploadImage: async (projectId: string, file: Blob): Promise<IServerResponse<{ id: string }>> => {
    const formData = new FormData();
    formData.append('file', file, 'image');
    const response = await apiClient.post<IServerResponse<{ id: string }>>(
      `${root(projectId)}/images`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    return response.data;
  },

  getImage: async (projectId: string, imageId: string): Promise<Blob> => {
    const response = await apiClient.get<Blob>(`${root(projectId)}/images/${imageId}`, {
      responseType: 'blob',
    });
    return response.data;
  },

  /**
   * Uploads a video. Videos are large, so the request has no time limit and
   * reports its progress (0..1) while the file is sent.
   */
  uploadVideo: async (
    projectId: string,
    file: Blob,
    onProgress?: (fraction: number) => void
  ): Promise<IServerResponse<{ id: string; mime_type?: string }>> => {
    const formData = new FormData();
    formData.append('file', file, 'video');
    const response = await apiClient.post<IServerResponse<{ id: string; mime_type?: string }>>(
      `${root(projectId)}/videos`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 0,
        onUploadProgress: event => {
          if (onProgress && event.total) onProgress(event.loaded / event.total);
        },
      }
    );
    return response.data;
  },

  /** Address the player streams a video from (the server supports seeking with Range requests). */
  getVideoUrl: (projectId: string, videoId: string): string =>
    `${config.apiUrl}${root(projectId)}/videos/${videoId}`,

  /** Downloads a whole video (board export only; playback streams from `getVideoUrl`). */
  getVideo: async (projectId: string, videoId: string): Promise<Blob> => {
    const response = await apiClient.get<Blob>(`${root(projectId)}/videos/${videoId}`, {
      responseType: 'blob',
      timeout: 0,
    });
    return response.data;
  },

  createComment: async (
    projectId: string,
    body: { body: string; x?: number; y?: number; parent_id?: string | null }
  ): Promise<IServerResponse<IReferenceComment>> => {
    const response = await apiClient.post<IServerResponse<IReferenceComment>>(
      `${root(projectId)}/comments`,
      body
    );
    return response.data;
  },

  updateComment: async (
    projectId: string,
    commentId: string,
    body: { body?: string; is_resolved?: boolean; x?: number; y?: number }
  ): Promise<IServerResponse<IReferenceComment>> => {
    const response = await apiClient.put<IServerResponse<IReferenceComment>>(
      `${root(projectId)}/comments/${commentId}`,
      body
    );
    return response.data;
  },

  deleteComment: async (projectId: string, commentId: string): Promise<IServerResponse<null>> => {
    const response = await apiClient.delete<IServerResponse<null>>(
      `${root(projectId)}/comments/${commentId}`
    );
    return response.data;
  },
};

export default projectReferenceBoardApiService;
