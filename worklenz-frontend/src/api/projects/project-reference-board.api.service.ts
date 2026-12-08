import apiClient from '@api/api-client';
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
