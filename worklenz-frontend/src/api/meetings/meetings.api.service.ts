import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import {
  ICreateMeetingRequest,
  IMeetingDetail,
  IMeetingDetailResponse,
  IMeetingJoinRequestItem,
  IMeetingsListResponse,
  IMeetingTokenResponse,
  IMuteAllParticipantsResponse,
  IRemoveMeetingParticipantPayload,
  IRespondJoinRequestPayload,
  JoinRequestStatus,
} from '@/types/meetings/meetings.types';
import { ensureCsrfToken, getCsrfToken } from '../api-client';
import config from '@/config/env';

export const meetingsApi = createApi({
  reducerPath: 'meetingsApi',
  baseQuery: fetchBaseQuery({
    baseUrl: `${config.apiUrl}${API_BASE_URL}/meetings`,
    prepareHeaders: async headers => {
      let token = getCsrfToken();
      if (!token) {
        try {
          token = await ensureCsrfToken();
        } catch (error) {
          console.error('[CSRF] Failed to refresh CSRF token:', error);
        }
      }
      if (token) {
        headers.set('X-CSRF-Token', token);
      }
      headers.set('Content-Type', 'application/json');
      return headers;
    },
    credentials: 'include',
  }),
  tagTypes: ['Meetings', 'MeetingDetail', 'MeetingRequests'],
  endpoints: builder => ({
    getMeetings: builder.query<IServerResponse<IMeetingsListResponse>, void>({
      query: () => '',
      providesTags: ['Meetings'],
    }),

    getMeetingById: builder.query<IServerResponse<IMeetingDetailResponse>, string>({
      query: meetingId => `/${meetingId}`,
      providesTags: (_result, _error, meetingId) => [
        'MeetingDetail',
        { type: 'MeetingDetail', id: meetingId },
      ],
    }),

    createMeeting: builder.mutation<IServerResponse<IMeetingDetail>, ICreateMeetingRequest>({
      query: body => ({
        url: '',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Meetings'],
    }),

    deleteMeeting: builder.mutation<IServerResponse<{ id: string }>, string>({
      query: meetingId => ({
        url: `/${meetingId}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['Meetings', 'MeetingDetail', 'MeetingRequests'],
    }),

    requestToJoinMeeting: builder.mutation<
      IServerResponse<{ status: JoinRequestStatus; requestId?: string }>,
      string
    >({
      query: meetingId => ({
        url: `/${meetingId}/join-request`,
        method: 'POST',
      }),
      invalidatesTags: ['Meetings', 'MeetingDetail'],
    }),

    cancelJoinRequest: builder.mutation<IServerResponse<{ cancelled: boolean }>, string>({
      query: meetingId => ({
        url: `/${meetingId}/join-request`,
        method: 'DELETE',
      }),
      invalidatesTags: ['Meetings', 'MeetingDetail'],
    }),

    getJoinRequests: builder.query<IServerResponse<IMeetingJoinRequestItem[]>, string>({
      query: meetingId => `/${meetingId}/requests`,
      providesTags: (_result, _error, meetingId) => [
        'MeetingRequests',
        { type: 'MeetingRequests', id: meetingId },
      ],
    }),

    respondToJoinRequest: builder.mutation<
      IServerResponse<IMeetingJoinRequestItem>,
      IRespondJoinRequestPayload
    >({
      query: ({ meetingId, requestId, action }) => ({
        url: `/${meetingId}/requests/${requestId}/respond`,
        method: 'POST',
        body: { action },
      }),
      invalidatesTags: ['Meetings', 'MeetingDetail', 'MeetingRequests'],
    }),

    muteAllParticipants: builder.mutation<IServerResponse<IMuteAllParticipantsResponse>, string>({
      query: meetingId => ({
        url: `/${meetingId}/mute-all`,
        method: 'POST',
      }),
    }),

    removeMeetingParticipant: builder.mutation<
      IServerResponse<{ removed: boolean }>,
      IRemoveMeetingParticipantPayload
    >({
      query: ({ meetingId, userId }) => ({
        url: `/${meetingId}/participants/${userId}/remove`,
        method: 'POST',
      }),
      invalidatesTags: ['Meetings', 'MeetingDetail', 'MeetingRequests'],
    }),

    getMeetingToken: builder.mutation<
      IServerResponse<IMeetingTokenResponse>,
      { meetingId: string; clientInstanceId: string }
    >({
      query: ({ meetingId, clientInstanceId }) => ({
        url: `/${meetingId}/token`,
        method: 'POST',
        body: { clientInstanceId },
      }),
    }),
  }),
});

export const {
  useGetMeetingsQuery,
  useGetMeetingByIdQuery,
  useCreateMeetingMutation,
  useDeleteMeetingMutation,
  useRequestToJoinMeetingMutation,
  useCancelJoinRequestMutation,
  useGetJoinRequestsQuery,
  useRespondToJoinRequestMutation,
  useMuteAllParticipantsMutation,
  useRemoveMeetingParticipantMutation,
  useGetMeetingTokenMutation,
} = meetingsApi;

export default meetingsApi;
