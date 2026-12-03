import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import {
  IWorklenzReportMemberDetailResponse,
  IWorklenzReportTeamsResponse,
} from '@/types/worklenz-report/worklenz-report.types';
import { ensureCsrfToken, getCsrfToken } from '../api-client';
import config from '@/config/env';

export interface GetWorklenzReportTeamsParams {
  search?: string;
}

export interface GetWorklenzReportMemberDetailParams {
  teamMemberId: string;
  startDate?: string;
  endDate?: string;
}

export const worklenzReportApi = createApi({
  reducerPath: 'worklenzReportApi',
  baseQuery: fetchBaseQuery({
    baseUrl: `${config.apiUrl}${API_BASE_URL}/worklenz-report`,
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
  tagTypes: ['WorklenzReportTeams', 'WorklenzReportMemberDetail'],
  endpoints: builder => ({
    getWorklenzReportTeams: builder.query<
      IServerResponse<IWorklenzReportTeamsResponse>,
      GetWorklenzReportTeamsParams | void
    >({
      query: params => {
        const search = params && params.search ? `?search=${encodeURIComponent(params.search)}` : '';
        return `/teams${search}`;
      },
      providesTags: ['WorklenzReportTeams'],
    }),

    getWorklenzReportMemberDetail: builder.query<
      IServerResponse<IWorklenzReportMemberDetailResponse>,
      GetWorklenzReportMemberDetailParams
    >({
      query: ({ teamMemberId, startDate, endDate }) => {
        const searchParams = new URLSearchParams();
        if (startDate) searchParams.set('start_date', startDate);
        if (endDate) searchParams.set('end_date', endDate);
        const qs = searchParams.toString();
        return `/members/${teamMemberId}${qs ? `?${qs}` : ''}`;
      },
      providesTags: (_result, _error, arg) => [
        { type: 'WorklenzReportMemberDetail', id: arg.teamMemberId },
      ],
    }),
  }),
});

export const {
  useGetWorklenzReportTeamsQuery,
  useGetWorklenzReportMemberDetailQuery,
} = worklenzReportApi;
