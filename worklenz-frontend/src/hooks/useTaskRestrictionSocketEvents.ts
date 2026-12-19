import { useEffect } from 'react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import alertService from '@/services/alerts/alertService';
import type { AppDispatch, RootState } from '@/app/store';
import { fetchTasksV3 } from '@/features/task-management/task-management.slice';
import { fetchEnhancedKanbanGroups } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { applyTaskApproval } from '@/features/task-restrictions/apply-task-approval';
import { applyTaskReporters } from '@/components/task-reporters/apply-task-reporters';
import type { ITaskReportersChangeEvent } from '@/types/tasks/task-reporter.types';
import {
  ITaskApprovalChangeEvent,
  ITaskChangeRejectedEvent,
} from '@/types/tasks/task-approval.types';

/**
 * Socket events of the member field restrictions and the done gate:
 * - TASK_CHANGE_REJECTED: the server refused a change (a Member editing a locked field, open subtasks,
 *   no approval). The message is already in the user's language; the list is reloaded so an optimistic
 *   update does not stay on screen.
 * - TASK_APPROVAL_CHANGE: a task's approval changed (here or on another client).
 * - TASK_REPORTERS_CHANGE: someone else changed the people who follow a task.
 */
/** The board keeps its own copy of the tasks: reload it only when it holds some. */
const reloadBoardIfLoaded =
  (projectId: string) =>
  (dispatch: AppDispatch, getState: () => RootState): void => {
    if (getState().enhancedKanbanReducer.taskGroups.length > 0) {
      void dispatch(fetchEnhancedKanbanGroups(projectId));
    }
  };

const useTaskRestrictionSocketEvents = (projectId?: string | null): void => {
  const { socket } = useSocket();
  const dispatch = useAppDispatch();

  useEffect(() => {
    if (!socket) return;

    const handleRejected = (event: ITaskChangeRejectedEvent | null) => {
      if (!event?.code) return;
      alertService.error('', event.message);
      if (!projectId) return;
      void dispatch(fetchTasksV3(projectId));
      void dispatch(reloadBoardIfLoaded(projectId));
    };

    const handleApprovalChange = (event: ITaskApprovalChangeEvent | null) => {
      if (!event?.task_id) return;
      dispatch(applyTaskApproval(event.task_id, event.approval_state));
    };

    const handleReportersChange = (event: ITaskReportersChangeEvent | null) => {
      if (!event?.task_id) return;
      dispatch(applyTaskReporters(event.task_id, event.reporters || []));
    };

    const rejectedEvent = SocketEvents.TASK_CHANGE_REJECTED.toString();
    const approvalEvent = SocketEvents.TASK_APPROVAL_CHANGE.toString();
    const reportersEvent = SocketEvents.TASK_REPORTERS_CHANGE.toString();
    socket.on(reportersEvent, handleReportersChange);
    socket.on(rejectedEvent, handleRejected);
    socket.on(approvalEvent, handleApprovalChange);
    return () => {
      socket.off(reportersEvent, handleReportersChange);
      socket.off(rejectedEvent, handleRejected);
      socket.off(approvalEvent, handleApprovalChange);
    };
  }, [socket, dispatch, projectId]);
};

export default useTaskRestrictionSocketEvents;
