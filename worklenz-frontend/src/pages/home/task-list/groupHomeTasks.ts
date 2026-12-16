import type { Dayjs } from 'dayjs';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { getDayGroup, type HomeDayGroup } from '../home-widgets/homeDates';

export type HomeTaskGroupId = 'pinned' | HomeDayGroup;

export interface HomeTaskGroup {
  id: HomeTaskGroupId;
  tasks: IMyTask[];
}

/**
 * Splits a list that is already in deadline order under headings (Today, Tomorrow, ...), keeping
 * that order. The server puts pinned tasks first whatever their deadline, so they get a heading of
 * their own; `hasPinnedGroup` is off where every task is pinned anyway.
 */
export const groupHomeTasks = (tasks: IMyTask[], hasPinnedGroup: boolean, now?: Dayjs): HomeTaskGroup[] => {
  const groups = new Map<HomeTaskGroupId, IMyTask[]>();
  for (const task of tasks) {
    const id = hasPinnedGroup && task.is_pinned ? 'pinned' : getDayGroup(task.end_date, now);
    const group = groups.get(id);
    if (group) group.push(task);
    else groups.set(id, [task]);
  }
  return Array.from(groups, ([id, grouped]) => ({ id, tasks: grouped }));
};
