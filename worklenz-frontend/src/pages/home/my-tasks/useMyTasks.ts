import { useCallback, useEffect, useRef } from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import homePageApi, {
  applyDeadlineToCachedTasks,
  useGetMyTasksOverviewQuery,
  useGetMyTasksQuery,
  useGetUnassignedTasksQuery,
} from '@/api/home-page/home-page.api.service';
import { useSetTaskDeadline } from '@/components/home-tasks/taskDatePicker/useSetTaskDeadline';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { message } from '@/shared/antd-imports';
import type { MyTasksViewId } from '@/types/home/home-page.types';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { formatShortDate, HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { getListSort, type MyTaskGrouping, type MyTaskSort } from './myTaskGroups';
import { getStripFilter, type StripKey } from './stripColumns';

export interface MyTaskFilters {
  search: string;
  statuses: string[];
  priorityIds: string[];
  projectIds: string[];
  assigneeIds: string[];
}

interface MyTasksParams {
  view: MyTasksViewId;
  filters: MyTaskFilters;
  grouping: MyTaskGrouping;
  sort: MyTaskSort;
  /** The column of the strip to list; null for all of them. */
  stripKey: StripKey | null;
  size: number;
}

/** `group_by` of GET /home/tasks. Unassigned tasks have an endpoint of their own. */
const GROUP_BY: Record<Exclude<MyTasksViewId, 'unassigned'>, number> = {
  assigned_to_me: 0,
  assigned_by_me: 1,
  all: 2,
};
export const getViewGroupBy = (view: MyTasksViewId): number => (view === 'unassigned' ? GROUP_BY.all : GROUP_BY[view]);

const QUERY_OPTIONS = { refetchOnMountOrArgChange: true };
/** Long enough for the server to have handled a new deadline. */
const SETTLE_MS = 1500;

const orUndefined = (values: string[]) => (values.length > 0 ? values : undefined);

/** The tasks of the My Tasks page, and the counts shown around them. */
export const useMyTasks = ({ view, filters, grouping, sort, stripKey, size }: MyTasksParams) => {
  const isUnassigned = view === 'unassigned';
  const filterArgs = {
    time_zone: HOME_TIME_ZONE,
    status: orUndefined(filters.statuses),
    priorityIds: orUndefined(filters.priorityIds),
    projectIds: orUndefined(filters.projectIds),
    assigneeIds: orUndefined(filters.assigneeIds),
    search: filters.search || undefined,
  };
  const overview = useGetMyTasksOverviewQuery({ ...filterArgs, view }, QUERY_OPTIONS);

  const today = overview.data?.body?.today ?? dayjs().format('YYYY-MM-DD');
  const listArgs = { ...filterArgs, ...getListSort(grouping, sort), ...getStripFilter(stripKey, today), index: 1, size };
  const assigned = useGetMyTasksQuery(
    {
      ...listArgs,
      tasks_group_by: getViewGroupBy(view),
      current_tab: 'All',
      current_view: 0,
      is_calendar_view: false,
      selected_date: null,
    },
    { ...QUERY_OPTIONS, skip: isUnassigned }
  );
  const unassigned = useGetUnassignedTasksQuery(listArgs, { ...QUERY_OPTIONS, skip: !isUnassigned });
  const { data, currentData, isError, refetch } = isUnassigned ? unassigned : assigned;

  return {
    overview: overview.data?.body,
    tasks: data?.body?.tasks,
    total: Number(data?.body?.total ?? 0),
    /** The rows still belong to the previous tab, day or filter. */
    isStale: !currentData,
    isError,
    refetch,
  };
};

/** Gives a task another deadline. It moves to its new place at once, before the server answers. */
export const useMoveTask = () => {
  const { t } = useTranslation('home');
  const dispatch = useAppDispatch();
  const setDeadline = useSetTaskDeadline();
  const settleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settleTimer.current), []);

  return useCallback(
    (task: IMyTask, day: string | null) => {
      if (!task.id || day === (task.end_date?.slice(0, 10) ?? null)) return;
      const start = task.start_date?.slice(0, 10);
      if (day && start && day < start) {
        message.warning(
          t('myTasksView.startsLater', {
            defaultValue: "This task doesn't start until {{day}}.",
            day: formatShortDate(dayjs(start)),
          })
        );
        return;
      }
      dispatch((d, getState) => applyDeadlineToCachedTasks(d, getState, task.id ?? '', day));
      setDeadline(task, day);
      // The server's answer refreshes the lists, but it stays silent when the user may not change this task.
      clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => dispatch(homePageApi.util.invalidateTags(['myTasks'])), SETTLE_MS);
    },
    [dispatch, setDeadline, t]
  );
};
