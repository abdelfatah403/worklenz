import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { Task } from '@/types/task-management.types';
import { ITaskStatus } from '@/types/tasks/taskStatus.types';
import { updateTask } from '@/features/task-management/task-management.slice';
import { checkTaskDependencyStatus } from '@/utils/check-task-dependency-status';
import alertService from '@/services/alerts/alertService';
import useTaskDoneGate from '@/hooks/useTaskDoneGate';
import { taskApprovalApiService } from '@/api/tasks/task-approval.api.service';
import { applyTaskApproval } from '@/features/task-restrictions/apply-task-approval';
import logger from '@/utils/errorLogger';

const normalize = (value: string) => (value || '').toLowerCase().replace(/\s|_/g, '');

/** A task's `status` can be a status id, a status name or a category ("todo", "doing", "done"). */
export const findTaskStatus = <T extends Pick<ITaskStatus, 'id' | 'name' | 'category_name'>>(
  statusList: T[],
  taskStatus?: string
): T | undefined => {
  const value = taskStatus || '';
  const byIdOrName = statusList.find(
    status =>
      status.id === value ||
      status.name?.toLowerCase() === value.toLowerCase() ||
      normalize(status.name || '') === normalize(value)
  );
  if (byIdOrName) return byIdOrName;

  const category = normalize(value);
  if (!['todo', 'doing', 'done'].includes(category)) return undefined;
  // The doing status is not necessarily called "Doing" (the default is "Working on it"): fall back
  // to the first status of that category.
  return statusList.find(status => normalize(status.category_name || '') === category);
};

/**
 * Changes a task's status: dependency check, done gate (subtasks first, then approval), optimistic
 * update and the socket event. `active` looks the done gate up (the status menu is open).
 * `optimistic: false` is for tasks that aren't in the task list's store (the board): the server's
 * answer updates those.
 */
const useTaskStatusChange = (
  task: Task,
  projectId: string,
  active: boolean,
  { optimistic = true }: { optimistic?: boolean } = {}
) => {
  const { t } = useTranslation('task-list-table');
  const dispatch = useAppDispatch();
  const { socket, connected } = useSocket();
  const statusList = useAppSelector(state => state.taskStatusReducer.status);

  const currentStatus = useMemo(
    () => findTaskStatus(statusList, task.status),
    [statusList, task.status]
  );

  const { gate: doneGate, isChecking: isCheckingDoneGate } = useTaskDoneGate({
    taskId: task.id,
    isSubtask: !!task.parent_task_id,
    isDone: currentStatus?.is_done === true,
    approvalState: task.approval_state,
    subTasksCount: task.sub_tasks_count,
    active,
  });

  /** Resolves to true when the menu can close, false when nothing happened. */
  const changeStatus = useCallback(
    async (statusId: string): Promise<boolean> => {
      if (!task.id || !statusId || !connected) return false;

      const isDoneTarget = statusList.find(status => status.id === statusId)?.is_done === true;
      if (isDoneTarget && (doneGate.blocked || isCheckingDoneGate)) return false;

      // Check dependencies BEFORE making any changes
      if (task.status !== statusId) {
        const canContinue = await checkTaskDependencyStatus(task.id, statusId);
        if (!canContinue) {
          alertService.error(
            t('errors.taskNotCompleted', { defaultValue: 'Task is not completed' }),
            t('errors.completeTaskDependencies', {
              defaultValue: 'Please complete the task dependencies before proceeding',
            })
          );
          return true;
        }
      }

      // "Approve and mark done": an authorised approver approves and completes in one step. The
      // server moves the task and broadcasts the status change.
      if (isDoneTarget && doneGate.approveAndComplete) {
        const approve = async () => {
          try {
            const response = await taskApprovalApiService.setApproval(task.id, {
              mark_done: true,
              status_id: statusId,
            });
            if (response.done && response.body?.approval) {
              dispatch(applyTaskApproval(task.id, response.body.approval.approval_state));
              if (response.body.completed && optimistic) {
                dispatch(
                  updateTask({
                    ...task,
                    status: statusId,
                    approval_state: response.body.approval.approval_state,
                    updatedAt: new Date().toISOString(),
                  })
                );
              }
            }
          } catch (error) {
            logger.error('Approve and mark done failed', error);
          }
        };
        void approve();
        return true;
      }

      // Optimistic update: immediately update the task status in Redux for instant feedback
      if (optimistic) {
        dispatch(updateTask({ ...task, status: statusId, updatedAt: new Date().toISOString() }));
      }

      // Emit socket event for server-side update and real-time sync
      socket?.emit(
        SocketEvents.TASK_STATUS_CHANGE.toString(),
        JSON.stringify({
          task_id: task.id,
          status_id: statusId,
          parent_task: task.parent_task_id || null,
          team_id: projectId,
        })
      );
      return true;
    },
    [task, connected, socket, projectId, dispatch, t, statusList, doneGate, isCheckingDoneGate, optimistic]
  );

  return { statusList, currentStatus, doneGate, isCheckingDoneGate, changeStatus };
};

export default useTaskStatusChange;
