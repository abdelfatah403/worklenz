import {
  ITaskApprovalView,
  ITaskFieldPermissionFlags,
  TaskApprovalState,
} from '@/types/tasks/task-approval.types';

/**
 * Member field restrictions and the done gate, as the UI sees them. The server enforces all of it
 * (worklenz-backend/src/shared/task-edit-restrictions.ts); this only decides what to show.
 */
export interface ITaskFieldPermissions {
  /** May change dates, assignees, labels, phase and priority. */
  canEditRestrictedFields: boolean;
  /** A task needs a Team Lead / Head approval before Done. */
  requireApprovalBeforeDone: boolean;
  /** A parent task needs all its subtasks done before Done. */
  parentDoneRequiresSubtasksDone: boolean;
  /** May approve every task of the project (Owner / Admin / Project Manager). */
  canApproveAllTasks: boolean;
  /** May hold approval rights on some tasks (Team Lead / Head / manager). */
  mayApproveTasks: boolean;
}

/** Without flags (older server, or outside a project) nothing is locked in the UI. */
export const OPEN_TASK_FIELD_PERMISSIONS: ITaskFieldPermissions = {
  canEditRestrictedFields: true,
  requireApprovalBeforeDone: false,
  parentDoneRequiresSubtasksDone: false,
  canApproveAllTasks: false,
  mayApproveTasks: false,
};

export const toTaskFieldPermissions = (
  flags: ITaskFieldPermissionFlags | null | undefined
): ITaskFieldPermissions => {
  if (!flags) return OPEN_TASK_FIELD_PERMISSIONS;
  return {
    canEditRestrictedFields: flags.can_edit_restricted_fields !== false,
    requireApprovalBeforeDone: flags.require_approval_before_done === true,
    parentDoneRequiresSubtasksDone: flags.parent_done_requires_subtasks_done === true,
    canApproveAllTasks: flags.can_approve_all_tasks === true,
    mayApproveTasks: flags.may_approve_tasks === true || flags.can_approve_all_tasks === true,
  };
};

export const isApprovedState = (state: TaskApprovalState | null | undefined): boolean =>
  state === 'team_lead_approved' || state === 'head_approved';

export type DoneGateReason = 'subtasks' | 'approval';

export interface IDoneGateInput {
  permissions: ITaskFieldPermissions;
  /** The task is a subtask (approvals are per parent task). */
  isSubtask: boolean;
  /** The task is already in a done status (moving between done statuses is free). */
  isDone: boolean;
  approvalState: TaskApprovalState | null | undefined;
  /** Open / total subtasks when known (from the approval endpoint). */
  openSubtasks?: number | null;
  totalSubtasks?: number | null;
  /** The user may approve this task (from the approval endpoint). */
  canApprove?: boolean;
}

export interface IDoneGate {
  /** The Done options cannot be used. */
  blocked: boolean;
  reason: DoneGateReason | null;
  openSubtasks: number;
  totalSubtasks: number;
  /** Not approved, but this user may approve: choosing Done approves and completes in one step. */
  approveAndComplete: boolean;
}

/** What stops a task from being marked Done: open subtasks first, then the approval. */
export const getDoneGate = ({
  permissions,
  isSubtask,
  isDone,
  approvalState,
  openSubtasks,
  totalSubtasks,
  canApprove = false,
}: IDoneGateInput): IDoneGate => {
  const open = Number(openSubtasks) || 0;
  const total = Number(totalSubtasks) || 0;
  const free: IDoneGate = {
    blocked: false,
    reason: null,
    openSubtasks: open,
    totalSubtasks: total,
    approveAndComplete: false,
  };
  if (isDone) return free;
  if (permissions.parentDoneRequiresSubtasksDone && open > 0) {
    return { ...free, blocked: true, reason: 'subtasks' };
  }
  if (permissions.requireApprovalBeforeDone && !isSubtask && !isApprovedState(approvalState)) {
    if (canApprove) return { ...free, approveAndComplete: true };
    return { ...free, blocked: true, reason: 'approval' };
  }
  return free;
};

/** The highest approval this user may give on the task, or null. */
export const highestApproval = (
  approval: Pick<ITaskApprovalView, 'can_team_lead_approve' | 'can_head_approve'> | null | undefined
): TaskApprovalState | null => {
  if (approval?.can_head_approve) return 'head_approved';
  if (approval?.can_team_lead_approve) return 'team_lead_approved';
  return null;
};

/**
 * The states this user may move the approval to from its current state. Subtasks are approved too, by
 * the same rights as parent tasks (resolved by the server per task); a subtask still does not need an
 * approval to be done.
 */
export const allowedApprovalStates = (
  approval: Pick<ITaskApprovalView, 'can_team_lead_approve' | 'can_head_approve' | 'approval_state' | 'is_subtask'> | null | undefined
): TaskApprovalState[] => {
  if (!approval) return [];
  const canTeamLead = approval.can_team_lead_approve || approval.can_head_approve;
  if (!canTeamLead) return [];
  // A Head approval is only given, or taken away, by a Head.
  if (approval.approval_state === 'head_approved' && !approval.can_head_approve) return [];
  const states: TaskApprovalState[] = ['none', 'pending', 'team_lead_approved'];
  if (approval.can_head_approve) states.push('head_approved');
  states.push('rejected');
  return states.filter(state => state !== approval.approval_state);
};
