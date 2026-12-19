import type { AppDispatch } from '@/app/store';
import { setTaskReporters as setDrawerTaskReporters } from '@/features/task-drawer/task-drawer.slice';
import { setTaskReporters as setListTaskReporters } from '@/features/task-management/task-management.slice';
import type { ITaskReporter } from '@/types/tasks/task-reporter.types';

/** Shows a task's reporters everywhere it is on screen: the open task panel and the task list. */
export const applyTaskReporters =
  (taskId: string, reporters: ITaskReporter[]) =>
  (dispatch: AppDispatch): void => {
    dispatch(setDrawerTaskReporters({ taskId, reporters }));
    dispatch(setListTaskReporters({ taskId, reporters }));
  };
