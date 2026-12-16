import apiClient from '@/api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import { IPinnedProjectComment } from '@/types/home/inbox.types';
import { toQueryString } from '@/utils/toQueryString';
import {
  IChatSearchResult,
  IInboxChatFlags,
  ITeamChat,
  ITeamChatPerson,
} from '@/types/home/team-chat.types';
import { IProjectUpdateCommentViewModel } from '@/types/project/project.types';
import { IProjectCommentsCreateRequest } from '@/types/project/projectComments.types';

const rootUrl = `${API_BASE_URL}/team-chats`;

type UploadedFile = { name: string; url: string; key: string; type?: string; size?: number };

const get = async <T>(path: string) =>
  (await apiClient.get<IServerResponse<T>>(`${rootUrl}${path}`)).data;
const post = async <T>(path: string, body: unknown) =>
  (await apiClient.post<IServerResponse<T>>(`${rootUrl}${path}`, body)).data;
const put = async <T>(path: string, body: unknown = {}) =>
  (await apiClient.put<IServerResponse<T>>(`${rootUrl}${path}`, body)).data;
const del = async <T>(path: string) =>
  (await apiClient.delete<IServerResponse<T>>(`${rootUrl}${path}`)).data;

/**
 * Personal and group chats. The second half uses the method names of projectCommentsApiService, so
 * the message thread works with either (see chat-thread-api.ts).
 */
export const teamChatsApiService = {
  getChats: () => get<ITeamChat[]>('/'),
  getPeople: () => get<ITeamChatPerson[]>('/people'),
  openDirect: (userId: string) => post<ITeamChat>('/direct', { user_id: userId }),
  createGroup: (name: string, memberIds: string[]) =>
    post<ITeamChat>('/groups', { name, member_ids: memberIds }),
  renameGroup: (chatId: string, name: string) => put<ITeamChat>(`/${chatId}`, { name }),
  setGroupImage: (chatId: string, fileData: string) =>
    put<ITeamChat>(`/${chatId}/image`, { fileData }),
  removeGroupImage: (chatId: string) => del<ITeamChat>(`/${chatId}/image`),
  addMembers: (chatId: string, memberIds: string[]) =>
    post<ITeamChat>(`/${chatId}/members`, { member_ids: memberIds }),
  /** Removes someone from a group, or leaves it when given your own id. */
  removeMember: (chatId: string, userId: string) =>
    del<ITeamChat | null>(`/${chatId}/members/${userId}`),

  setMemberRole: (chatId: string, userId: string, role: 'admin' | 'member') =>
    put<ITeamChat>(`/${chatId}/members/${userId}/role`, { role }),
  /** A personal chat is deleted for the user only, a group for everyone (admins). */
  deleteChat: (chatId: string) => del<null>(`/${chatId}`),
  searchMessages: (chatId: string, query: string) =>
    get<IChatSearchResult[]>(`/${chatId}/search${toQueryString({ q: query })}`),

  // Archive and favorites, for every kind of chat in the inbox
  getFlags: () => get<IInboxChatFlags[]>('/flags'),
  setFlags: (key: string, flags: Partial<Omit<IInboxChatFlags, 'key'>>) =>
    put<IInboxChatFlags>('/flags', { key, ...flags }),

  // Message thread
  getByProjectId: (chatId: string, _isLimit?: boolean, before?: string, until?: string) =>
    get<IProjectUpdateCommentViewModel[]>(
      `/${chatId}/messages${before ? toQueryString({ before, until }) : ''}`
    ),
  createProjectComment: ({ project_id: chatId, ...body }: IProjectCommentsCreateRequest) =>
    post<IProjectCommentsCreateRequest>(`/${chatId}/messages`, body),
  markConversationRead: (chatId: string) => put<null>(`/${chatId}/read`),
  getPinnedByProjectId: (chatId: string) => get<IPinnedProjectComment[]>(`/${chatId}/pinned`),
  setPinned: (messageId: string, _chatId: string, pinned: boolean) =>
    put<any>(`/messages/${messageId}/pin`, { pinned }),
  editComment: (messageId: string, content: string, mentionIds: string[] = []) =>
    put<any>(`/messages/${messageId}`, { content, mention_ids: mentionIds }),
  deleteComment: (messageId: string) => del<any>(`/messages/${messageId}`),
  addReaction: (messageId: string, emoji: string) =>
    post<any>(`/messages/${messageId}/reactions/add`, { emoji }),
  removeReaction: (messageId: string, emoji: string) =>
    post<any>(`/messages/${messageId}/reactions/remove`, { emoji }),
  presignCommentAttachment: (chatId: string, file: { name: string; size: number }) =>
    post<{ upload_url: string; key: string; expires_in: number }>(
      `/${chatId}/attachments/presign`,
      { fileName: file.name, size: file.size }
    ),
  confirmCommentAttachment: (chatId: string, key: string, fileName: string, fileType: string) =>
    post<UploadedFile>(`/${chatId}/attachments/confirm`, { key, fileName, fileType }),
  uploadCommentAttachment: (chatId: string, fileData: string, fileName: string, fileType: string) =>
    post<UploadedFile>(`/${chatId}/attachments/upload`, { fileData, fileName, fileType }),
};
