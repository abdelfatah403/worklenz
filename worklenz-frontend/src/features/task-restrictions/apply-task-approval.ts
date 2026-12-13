import type { AppDispatch, RootState } from '@/app/store';
import { updateTask } from '@/features/task-management/task-management.slice';
import { setTaskApprovalState } from '@/features/task-drawer/task-drawer.slice';
import { TaskApprovalState } from '@/types/tasks/task-approval.types';

/** Thunk: writes a task's approval into the task list and the open task drawer. */
export const applyTaskApproval =
  (taskId: string, approvalState: TaskApprovalState) =>
  (dispatch: AppDispatch, getState: () => RootState): void => {
    const task = getState().taskManagement.entities[taskId];
    if (task && task.approval_state !== approvalState) {
      dispatch(updateTask({ ...task, approval_state: approvalState }));
    }
    dispatch(setTaskApprovalState({ taskId, approvalState }));
  };
