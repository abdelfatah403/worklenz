import { BaseQueryFn, createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { ThunkDispatch, UnknownAction } from '@reduxjs/toolkit';
import type { HomePreferences } from '@/features/home-page/homePreferences.slice';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';
import { toQueryString } from '@/utils/toQueryString';
import {
  IHomeTasksModel,
  IHomeTasksConfig,
  IHomeCalendarTask,
  IHomeTaskFilterOptions,
  IHomeNextUp,
  IHomeProjectProgress,
  IHomeTeammate,
  IHomeTimeWeek,
  IHomeWaitingTask,
  IHomeWeek,
  IMyTasksOverview,
  MyTasksViewId,
} from '@/types/home/home-page.types';
import { IMyTask } from '@/types/home/my-tasks.types';
import { IProject } from '@/types/project/project.types';
import { IClient } from '@/types/client.types';
import { getCsrfToken, ensureCsrfToken } from '../api-client';
import config from '@/config/env';
import dayjs from 'dayjs';

const rootUrl = '/home';

type MyTasksFilterArgs = Pick<
  IHomeTasksConfig,
  'time_zone' | 'status' | 'priorityIds' | 'projectIds' | 'assigneeIds' | 'search'
>;
type MyTasksListArgs = Pick<
  IHomeTasksConfig,
  'index' | 'size' | 'sortField' | 'sortOrder' | 'thenSortField' | 'thenSortOrder' | 'noDueOnly' | 'dueFrom' | 'dueTo'
>;

const toFilterParams = (args: MyTasksFilterArgs) => ({
  time_zone: args.time_zone,
  status: args.status,
  priority_ids: args.priorityIds,
  project_ids: args.projectIds,
  assignee_ids: args.assigneeIds,
  search: args.search,
});

const toListParams = (args: MyTasksListArgs) => ({
  index: args.index,
  size: args.size,
  sort_field: args.sortField,
  sort_order: args.sortOrder,
  then_sort_field: args.thenSortField,
  then_sort_order: args.thenSortOrder,
  no_due_only: args.noDueOnly,
  due_from: args.dueFrom,
  due_to: args.dueTo,
});

/** What POST/DELETE /home/pinned-tasks/:taskId return. */
export interface IHomePinResult {
  task_id: string;
  is_pinned: boolean;
  pinned_at?: string;
}

/** GET/PUT /home/preferences. `updated_at` is null when the user has never saved. */
export interface IHomePreferencesResponse {
  preferences: HomePreferences;
  updated_at: string | null;
}

const api = createApi({
  reducerPath: 'homePageApi',
  baseQuery: fetchBaseQuery({
    baseUrl: `${config.apiUrl}${API_BASE_URL}`,
    prepareHeaders: async headers => {
      // Get CSRF token, refresh if needed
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
  tagTypes: [
    'personalTasks',
    'projects',
    'teamProjects',
    'myTasks',
    'taskCounts',
    'calendarTasks',
    'clientsLookup',
    'homeTaskList',
    'homeNextUp',
    'homeTime',
    'homeWaiting',
  ],
  endpoints: builder => ({
    getPersonalTasks: builder.query<IServerResponse<IMyTask[]>, { filter?: string; year?: string } | void>({
      query: (params) => {
        if (!params) return `${rootUrl}/personal-tasks`;
        const { filter, year } = params;

        let startDate: string | undefined;
        let endDate: string | undefined;

        if (filter === 'today') {
          startDate = dayjs().startOf('day').toISOString();
          endDate = dayjs().endOf('day').toISOString();
        } else if (filter === 'week') {
          startDate = dayjs().startOf('week').toISOString();
          endDate = dayjs().endOf('week').toISOString();
        } else if (filter === 'month') {
          startDate = dayjs().startOf('month').toISOString();
          endDate = dayjs().endOf('month').toISOString();
        } else if (filter === 'year' && year) {
          startDate = dayjs(year).startOf('year').toISOString();
          endDate = dayjs(year).endOf('year').toISOString();
        }

        const qs = toQueryString({ filter, year, startDate, endDate });
        return `${rootUrl}/personal-tasks${qs}`;
      },
      providesTags: ['personalTasks'],
    }),
    createPersonalTask: builder.mutation<IServerResponse<any>, IMyTask>({
      query: body => ({
        url: `${rootUrl}/personal-task`,
        method: 'POST',
        body,
      }),
    }),
    markPersonalTaskAsDone: builder.mutation<IServerResponse<any>, string>({
      query: taskId => ({
        url: `${rootUrl}/update-personal-task`,
        method: 'PUT',
        body: { id: taskId },
      }),
    }),
    getTaskStats: builder.query<
      IServerResponse<{
        today: number;
        tomorrow: number;
        week: number;
        upcoming: number;
        no_due_date: number;
        /** Every open task, with or without a deadline. */
        open: number;
        overdue: number;
        completed_today: number;
        completed_week: number;
      }>,
      { group_by: number; time_zone: string }
    >({
      query: ({ group_by, time_zone }) =>
        `${rootUrl}/task-stats${toQueryString({ group_by, time_zone })}`,
      providesTags: ['myTasks'],
    }),
    getHomeWeek: builder.query<IServerResponse<IHomeWeek>, { offset: number; time_zone: string }>({
      query: params => `${rootUrl}/week${toQueryString(params)}`,
      providesTags: ['myTasks', 'calendarTasks'],
    }),
    getHomeNextUp: builder.query<IServerResponse<IHomeNextUp | null>, { time_zone: string }>({
      query: params => `${rootUrl}/next-up${toQueryString(params)}`,
      providesTags: ['myTasks', 'homeNextUp'],
    }),
    getMyTasks: builder.query<IServerResponse<IHomeTasksModel>, IHomeTasksConfig>({
      query: config => {
        const {
          tasks_group_by, current_tab, is_calendar_view, selected_date, overdueOnly, pinFirst,
        } = config;
        const url = `${rootUrl}/tasks${toQueryString({
          group_by: tasks_group_by,
          current_tab,
          is_calendar_view,
          selected_date: selected_date?.toISOString().split('T')[0],
          ...toFilterParams(config),
          ...toListParams(config),
          overdue_only: overdueOnly,
          pin_first: pinFirst,
        }, { arrayFormat: 'brackets' })}`;
        return url;
      },
      // 'homeTaskList' is separate from 'myTasks' so pinning refetches this list without also
      // refetching every other widget about tasks.
      providesTags: ['myTasks', 'homeTaskList'],
      // With varying page/filter args each combination is its own cache
      // entry. refetchOnMountOrArgChange (set by both consumers) still
      // forces a refetch on mount regardless, but keepUnusedDataFor: 60
      // means an in-flight/just-fetched entry survives a quick unmount+
      // remount (e.g. switching tabs and back) so RTK Query can dedupe
      // against it instead of always issuing a fresh request.
      keepUnusedDataFor: 60,
    }),
    pinHomeTask: builder.mutation<IServerResponse<IHomePinResult>, string>({
      query: taskId => ({ url: `${rootUrl}/pinned-tasks/${taskId}`, method: 'POST' }),
      // Refetch so the pinned task takes its place at the top across every page.
      invalidatesTags: ['homeTaskList'],
    }),
    unpinHomeTask: builder.mutation<IServerResponse<IHomePinResult>, string>({
      query: taskId => ({ url: `${rootUrl}/pinned-tasks/${taskId}`, method: 'DELETE' }),
      invalidatesTags: ['homeTaskList'],
    }),
    getHomePreferences: builder.query<IServerResponse<IHomePreferencesResponse>, string | void>({
      query: () => `${rootUrl}/preferences`,
    }),
    updateHomePreferences: builder.mutation<IServerResponse<IHomePreferencesResponse>, HomePreferences>({
      query: body => ({ url: `${rootUrl}/preferences`, method: 'PUT', body }),
    }),
    getUnassignedTasks: builder.query<IServerResponse<IHomeTasksModel>, MyTasksFilterArgs & MyTasksListArgs>({
      query: params =>
        `${rootUrl}/unassigned-tasks${toQueryString(
          { ...toFilterParams(params), ...toListParams(params) },
          { arrayFormat: 'brackets' }
        )}`,
      providesTags: ['myTasks'],
      keepUnusedDataFor: 60,
    }),
    getMyTasksOverview: builder.query<IServerResponse<IMyTasksOverview>, MyTasksFilterArgs & { view: MyTasksViewId }>({
      query: ({ view, ...filters }) =>
        `${rootUrl}/tasks/overview${toQueryString({ view, ...toFilterParams(filters) }, { arrayFormat: 'brackets' })}`,
      providesTags: ['myTasks'],
    }),
    getTaskFilterOptions: builder.query<IServerResponse<IHomeTaskFilterOptions>, { group_by: number }>({
      query: ({ group_by }) => `${rootUrl}/tasks/filter-options${toQueryString({ group_by })}`,
      providesTags: ['myTasks'],
    }),
    getProjects: builder.query<IServerResponse<IProject[]>, { view: number; limit?: number }>({
      query: ({ view, limit }) => `${rootUrl}/projects${toQueryString({ view, limit })}`,
    }),
    getProjectsByTeam: builder.query<IServerResponse<IProject[]>, void>({
      query: () => `${rootUrl}/team-projects`,
      providesTags: ['teamProjects'],
    }),
    getHomeProjectProgress: builder.query<IServerResponse<IHomeProjectProgress[]>, { time_zone: string }>({
      query: params => `${rootUrl}/project-progress${toQueryString(params)}`,
      providesTags: ['myTasks'],
    }),
    getHomeTimeWeek: builder.query<IServerResponse<IHomeTimeWeek>, { time_zone: string }>({
      query: params => `${rootUrl}/time-week${toQueryString(params)}`,
      providesTags: ['homeTime'],
    }),
    /** scope 'team': the whole team, the caller included (Home > My Team); otherwise the Home widget's 30. */
    getHomeTeamToday: builder.query<IServerResponse<IHomeTeammate[]>, { time_zone: string; scope?: 'team' }>({
      query: params => `${rootUrl}/team-today${toQueryString(params)}`,
      providesTags: ['myTasks'],
    }),
    getHomeWaiting: builder.query<IServerResponse<IHomeWaitingTask[]>, { time_zone: string }>({
      query: params => `${rootUrl}/waiting${toQueryString(params)}`,
      providesTags: ['myTasks', 'homeWaiting'],
    }),
    nudgeHomeTask: builder.mutation<IServerResponse<null>, string>({
      query: taskId => ({ url: `${rootUrl}/waiting/${taskId}/nudge`, method: 'POST' }),
      invalidatesTags: (_result, error) => (error ? [] : ['homeWaiting']),
    }),
    getClientsLookup: builder.query<IServerResponse<IClient[]>, void>({
      query: () => `/clients/lookup`,
      providesTags: ['clientsLookup'],
    }),
    getTaskCountsByMonth: builder.query<
      IServerResponse<Array<{ date: string; count: number }>>,
      { month: string; group_by: number; time_zone: string }
    >({
      query: ({ month, group_by, time_zone }) =>
        `${rootUrl}/task-counts${toQueryString({ month, group_by, time_zone })}`,
      providesTags: ['taskCounts'],
      keepUnusedDataFor: 300, // Cache for 5 minutes
    }),
    getTasksByDateRange: builder.query<
      IServerResponse<IHomeCalendarTask[]>,
      { start_date: string; end_date: string; group_by: number; time_zone: string }
    >({
      query: ({ start_date, end_date, group_by, time_zone }) =>
        `${rootUrl}/tasks-by-date-range${toQueryString({ start_date, end_date, group_by, time_zone })}`,
      providesTags: ['calendarTasks'],
      keepUnusedDataFor: 60,
    }),
  }),
});

/**
 * Flips `is_pinned` on a task in every cached My Tasks list, so the pin icon responds at once while
 * the request is in flight (the list is refetched afterwards to put the task in its real place).
 * Returns a function that puts the previous values back, for when the request fails.
 *
 * Dispatch it as a thunk: `const undo = dispatch((d, getState) => applyPinToCachedTasks(d, getState, id, true))`.
 */
type HomeApiState = Parameters<typeof api.util.selectCachedArgsForQuery>[0];

export const applyPinToCachedTasks = (
  dispatch: ThunkDispatch<HomeApiState, unknown, UnknownAction>,
  getState: () => HomeApiState,
  taskId: string,
  isPinned: boolean
): (() => void) => {
  const state = getState();
  const pinnedAt = isPinned ? new Date().toISOString() : null;
  const patches = api.util.selectCachedArgsForQuery(state, 'getMyTasks').map(arg =>
    dispatch(
      api.util.updateQueryData('getMyTasks', arg, draft => {
        for (const task of draft.body?.tasks ?? []) {
          if (task.id === taskId) {
            task.is_pinned = isPinned;
            task.pinned_at = pinnedAt;
          }
        }
      })
    )
  );
  return () => patches.forEach(patch => patch.undo());
};

/** Puts a deadline (YYYY-MM-DD, or null for none) on a task in every cached list, so it moves at once. */
export const applyDeadlineToCachedTasks = (
  dispatch: ThunkDispatch<HomeApiState, unknown, UnknownAction>,
  getState: () => HomeApiState,
  taskId: string,
  day: string | null
): void => {
  const setDeadline = (draft: IServerResponse<IHomeTasksModel>) => {
    const task = draft.body?.tasks.find(({ id }) => id === taskId);
    if (task) task.end_date = day ?? undefined;
  };
  const state = getState();
  for (const arg of api.util.selectCachedArgsForQuery(state, 'getMyTasks')) {
    dispatch(api.util.updateQueryData('getMyTasks', arg, setDeadline));
  }
  for (const arg of api.util.selectCachedArgsForQuery(state, 'getUnassignedTasks')) {
    dispatch(api.util.updateQueryData('getUnassignedTasks', arg, setDeadline));
  }
};

export const {
  usePinHomeTaskMutation,
  useUnpinHomeTaskMutation,
  useGetHomePreferencesQuery,
  useUpdateHomePreferencesMutation,
  useCreatePersonalTaskMutation,
  useGetMyTasksQuery,
  useGetUnassignedTasksQuery,
  useGetMyTasksOverviewQuery,
  useGetTaskFilterOptionsQuery,
  useGetTaskStatsQuery,
  useGetHomeWeekQuery,
  useGetHomeNextUpQuery,
  useGetPersonalTasksQuery,
  useGetProjectsQuery,
  useLazyGetProjectsQuery,
  useGetProjectsByTeamQuery,
  useGetHomeProjectProgressQuery,
  useGetHomeTimeWeekQuery,
  useGetHomeTeamTodayQuery,
  useGetHomeWaitingQuery,
  useNudgeHomeTaskMutation,
  useGetClientsLookupQuery,
  useMarkPersonalTaskAsDoneMutation,
  useGetTaskCountsByMonthQuery,
  useGetTasksByDateRangeQuery,
  util: { invalidateTags },
} = api;

export default api;
