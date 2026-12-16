import { useCallback } from 'react';
import { setNavigationContext } from '@/features/task-drawer/task-drawer.slice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';

/** Returns a function that opens a task of a list, with previous and next going through `tasks`. */
export const useOpenTaskInList = (tasks: IMyTask[]) => {
  const dispatch = useAppDispatch();
  const openTask = useOpenHomeTask();

  return useCallback(
    (task: IMyTask) => {
      const taskIds = tasks.map(({ id }) => id || '').filter(Boolean);
      dispatch(
        setNavigationContext({
          taskIds,
          currentIndex: Math.max(0, taskIds.indexOf(task.id || '')),
          sourceView: 'home',
          projectId: task.project_id || null,
        })
      );
      openTask(task.id || '', task.project_id || '');
    },
    [dispatch, openTask, tasks]
  );
};
