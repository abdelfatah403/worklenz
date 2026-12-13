import { useCallback, useEffect, useMemo, useState } from 'react';
import { taskApprovalApiService } from '@/api/tasks/task-approval.api.service';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';
import { getDoneGate, IDoneGate, isApprovedState } from '@/features/task-restrictions/task-restrictions.utils';
import { ITaskApprovalView, TaskApprovalState } from '@/types/tasks/task-approval.types';
import logger from '@/utils/errorLogger';

interface UseTaskDoneGateParams {
  taskId?: string;
  isSubtask: boolean;
  isDone: boolean;
  approvalState?: TaskApprovalState | null;
  /** Number of direct subtasks when the caller knows it; 0 skips the subtask lookup. */
  subTasksCount?: number | null;
  /** Look the details up now (the status menu is open). */
  active: boolean;
}

interface UseTaskDoneGateResult {
  gate: IDoneGate;
  /** The lookup is still running: the Done options stay disabled until it answers. */
  isChecking: boolean;
  approval: ITaskApprovalView | null;
}

/**
 * The done gate of one task for the status menus: open subtasks first, then the approval. The open
 * subtask count and the user's approval rights come from the server when the menu opens; the server
 * enforces the same rules whatever the UI shows.
 */
const useTaskDoneGate = ({
  taskId,
  isSubtask,
  isDone,
  approvalState,
  subTasksCount,
  active,
}: UseTaskDoneGateParams): UseTaskDoneGateResult => {
  const permissions = useTaskFieldPermissions();
  const [approval, setApproval] = useState<ITaskApprovalView | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  const needsSubtaskLookup = permissions.parentDoneRequiresSubtasksDone && subTasksCount !== 0;
  const needsApprovalLookup =
    permissions.requireApprovalBeforeDone &&
    !isSubtask &&
    !isApprovedState(approvalState) &&
    permissions.mayApproveTasks;
  const needsLookup = !isDone && (needsSubtaskLookup || needsApprovalLookup);

  const load = useCallback(async () => {
    if (!taskId) return;
    setIsChecking(true);
    try {
      const response = await taskApprovalApiService.getApproval(taskId);
      setApproval(response.done ? response.body : null);
    } catch (error) {
      logger.error('Failed to load the task done gate', error);
      setApproval(null);
    } finally {
      setIsChecking(false);
    }
  }, [taskId]);

  useEffect(() => {
    if (active && needsLookup) void load();
    if (!active) setApproval(null);
  }, [active, needsLookup, load, approvalState]);

  const gate = useMemo(
    () =>
      getDoneGate({
        permissions,
        isSubtask,
        isDone,
        approvalState: approval?.approval_state ?? approvalState,
        openSubtasks: approval?.open_subtasks,
        totalSubtasks: approval?.total_subtasks,
        canApprove: !!approval && (approval.can_team_lead_approve || approval.can_head_approve),
      }),
    [permissions, isSubtask, isDone, approval, approvalState]
  );

  return { gate, isChecking: active && needsLookup && isChecking, approval };
};

export default useTaskDoneGate;
