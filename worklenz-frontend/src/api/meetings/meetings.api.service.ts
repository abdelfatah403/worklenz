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
  IRoomSettings,
  IScheduledMeeting,
  IScheduleMeetingRequest,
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
  tagTypes: ['Meetings', 'MeetingDetail', 'MeetingRequests', 'ScheduledMeetings'],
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

    /** Meetings planned for later; with from/to, those in that range with each time (calendar). */
    getScheduledMeetings: builder.query<IServerResponse<IScheduledMeeting[]>, { from?: string; to?: string } | void>({
      query: range => ({ url: '/scheduled', params: range && range.from && range.to ? range : undefined }),
      providesTags: ['ScheduledMeetings'],
    }),
    scheduleMeeting: builder.mutation<IServerResponse<IScheduledMeeting>, IScheduleMeetingRequest>({
      query: body => ({ url: '/scheduled', method: 'POST', body }),
      invalidatesTags: ['ScheduledMeetings'],
    }),
    updateScheduledMeeting: builder.mutation<IServerResponse<IScheduledMeeting>, { id: string; body: IScheduleMeetingRequest }>({
      query: ({ id, body }) => ({ url: `/scheduled/${id}`, method: 'PUT', body }),
      invalidatesTags: ['ScheduledMeetings'],
    }),
    cancelScheduledMeeting: builder.mutation<IServerResponse<null>, string>({
      query: id => ({ url: `/scheduled/${id}`, method: 'DELETE' }),
      invalidatesTags: ['ScheduledMeetings'],
    }),
    respondToScheduledMeeting: builder.mutation<IServerResponse<IScheduledMeeting>, { id: string; response: 'going' | 'not_going' }>({
      query: ({ id, response }) => ({ url: `/scheduled/${id}/respond`, method: 'POST', body: { response } }),
      invalidatesTags: ['ScheduledMeetings'],
    }),
    startScheduledMeeting: builder.mutation<IServerResponse<IMeetingDetail>, string>({
      query: id => ({ url: `/scheduled/${id}/start`, method: 'POST' }),
      invalidatesTags: ['ScheduledMeetings', 'Meetings'],
    }),

    /** Room admin: lock the room so nobody new can ask to join. */
    setMeetingLocked: builder.mutation<IServerResponse<{ locked: boolean }>, { meetingId: string; locked: boolean }>({
      query: ({ meetingId, locked }) => ({ url: `/${meetingId}/lock`, method: 'PUT', body: { locked } }),
      invalidatesTags: ['Meetings', 'MeetingDetail'],
    }),

    /** Room admin: a short note shown to people waiting to be let in. */
    setMeetingWaitingNote: builder.mutation<
      IServerResponse<{ waiting_note: string | null }>,
      { meetingId: string; note: string | null }
    >({
      query: ({ meetingId, note }) => ({ url: `/${meetingId}/waiting-note`, method: 'PUT', body: { note } }),
      invalidatesTags: ['Meetings', 'MeetingDetail'],
    }),

    /** Room admin: teammates walk in, unmute, screen share, chat. */
    setRoomSettings: builder.mutation<
      IServerResponse<IRoomSettings>,
      { meetingId: string; settings: Partial<IRoomSettings> }
    >({
      query: ({ meetingId, settings }) => ({ url: `/${meetingId}/settings`, method: 'PUT', body: settings }),
      invalidatesTags: ['Meetings', 'MeetingDetail'],
    }),

    /** Room admin: give the room more time (15, 30 or 60 minutes). */
    extendMeeting: builder.mutation<
      IServerResponse<{ expires_at: string; duration_minutes: number }>,
      { meetingId: string; minutes: number }
    >({
      query: ({ meetingId, minutes }) => ({ url: `/${meetingId}/extend`, method: 'POST', body: { minutes } }),
      invalidatesTags: ['Meetings', 'MeetingDetail'],
    }),

    /** Room admin: let one person talk while unmuting is off for the room (or stop them). */
    allowParticipantMic: builder.mutation<
      IServerResponse<{ updated: number }>,
      { meetingId: string; userId: string; allow: boolean }
    >({
      query: ({ meetingId, userId, allow }) => ({
        url: `/${meetingId}/participants/${userId}/allow-mic`,
        method: 'POST',
        body: { allow },
      }),
    }),

    /** Room admin: turn off one person's microphone, camera or screen share. */
    muteMeetingParticipant: builder.mutation<
      IServerResponse<{ mutedCount: number }>,
      { meetingId: string; userId: string; source: 'microphone' | 'camera' | 'screen' }
    >({
      query: ({ meetingId, userId, source }) => ({
        url: `/${meetingId}/participants/${userId}/mute`,
        method: 'POST',
        body: { source },
      }),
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
  useMuteMeetingParticipantMutation,
  useSetMeetingLockedMutation,
  useGetScheduledMeetingsQuery,
  useScheduleMeetingMutation,
  useUpdateScheduledMeetingMutation,
  useCancelScheduledMeetingMutation,
  useRespondToScheduledMeetingMutation,
  useStartScheduledMeetingMutation,
  useSetMeetingWaitingNoteMutation,
  useSetRoomSettingsMutation,
  useExtendMeetingMutation,
  useAllowParticipantMicMutation,
  useGetMeetingTokenMutation,
} = meetingsApi;

export default meetingsApi;
