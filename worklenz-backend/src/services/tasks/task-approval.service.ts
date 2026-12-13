import db from "../../config/db";
import TasksController from "../../controllers/tasks-controller";
import TasksControllerV2 from "../../controllers/tasks-controller-v2";
import { TASK_STATUS_COLOR_ALPHA } from "../../shared/constants";
import { IO } from "../../shared/io";
import { checkPhaseCompletionGuard } from "../../shared/phase-completion-guard";
import {
  canChangeApprovalTo,
  DONE_BLOCKER_REASONS,
  getDoneBlocker,
  getDoneGateStates,
  getTaskApprovalRights,
  IDoneBlocker,
  isApprovedState,
  isTaskApprovalState,
  ITaskApprovalRights,
  TASK_APPROVAL_STATES,
  TASK_RESTRICTION_CODES,
  TaskApprovalState,
  TaskRestrictionCode,
} from "../../shared/task-edit-restrictions";
import { log_error } from "../../shared/utils";
import { SocketEvents } from "../../socket.io/events";
import { insertToActivityLogs } from "../activity-logs/activity-logs.service";
import { recordTaskStatusHistory } from "../reporting-analytics/task-status-history.service";

/**
 * Task approval ("Team Lead approved" / "Head approved") and "Approve and mark done".
 * Who may change what is decided by shared/task-edit-restrictions.ts (getTaskApprovalRights).
 */

export const APPROVAL_ACTIVITY_ATTRIBUTE = "approval";

export const TASK_APPROVAL_ERRORS = {
  NOT_FOUND: "TASK_NOT_FOUND",
  INVALID_STATE: "INVALID_APPROVAL_STATE",
  SUBTASK: "APPROVAL_SUBTASK",
  INVALID_STATUS: "INVALID_DONE_STATUS",
} as const;

export type TaskApprovalError =
  | (typeof TASK_APPROVAL_ERRORS)[keyof typeof TASK_APPROVAL_ERRORS]
  | TaskRestrictionCode;

/** Why an approved task was not completed in the same step. */
export const COMPLETION_BLOCKERS = {
  DEPENDENCIES: "dependencies",
  PHASE_ASSIGNEE: "phase_assignee",
} as const;

export type CompletionBlocker = (typeof COMPLETION_BLOCKERS)[keyof typeof COMPLETION_BLOCKERS];

export interface ITaskApprovalView {
  task_id: string;
  project_id: string | null;
  approval_state: TaskApprovalState;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  can_team_lead_approve: boolean;
  can_head_approve: boolean;
  is_subtask: boolean;
  /** Done gate: subtasks (all levels, archived/trashed ignored) that are not done yet. */
  open_subtasks: number;
  total_subtasks: number;
  /** The organization requires all subtasks done before the parent ("Parent task can't be done..."). */
  subtasks_must_be_done: boolean;
  /** The organization requires an approval before Done. */
  approval_required: boolean;
}

export interface ISetTaskApprovalInput {
  userId: string;
  taskId: string;
  /** Omitted with `markDone`: the highest approval the user may give. */
  state?: unknown;
  /** "Approve and mark done": also move the task to a done status. */
  markDone?: boolean;
  /** The done status to move to (defaults to the project's first done status). */
  statusId?: string | null;
  /** Socket of the acting client, left out of the room broadcast of the status change. */
  socketId?: string | null;
}

export interface ISetTaskApprovalResult {
  error?: TaskApprovalError;
  approval?: ITaskApprovalView;
  /** With SUBTASKS_OPEN: how many subtasks are still open. */
  open_subtasks?: number;
  total_subtasks?: number;
  completed?: boolean;
  status_id?: string | null;
  completion_blocker?: CompletionBlocker | null;
  phase_assignee_name?: string | null;
}

interface IApprovalRow {
  approval_state: string;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: Date | string | null;
}

interface IGateInfo {
  open_subtasks: number;
  total_subtasks: number;
  subtasks_must_be_done: boolean;
  approval_required: boolean;
}

const readGateInfo = async (taskId: string): Promise<IGateInfo> => {
  const [state] = await getDoneGateStates([taskId]);
  return {
    open_subtasks: state?.openSubtasks ?? 0,
    total_subtasks: state?.totalSubtasks ?? 0,
    subtasks_must_be_done: state?.requireSubtasksDone ?? true,
    approval_required: state?.requireApproval ?? true,
  };
};

const toView = (
  taskId: string,
  rights: ITaskApprovalRights,
  row: IApprovalRow | undefined,
  gate: IGateInfo
): ITaskApprovalView => ({
  ...gate,
  task_id: taskId,
  project_id: rights.projectId,
  approval_state: row && isTaskApprovalState(row.approval_state) ? row.approval_state : rights.approvalState,
  approved_by: row?.approved_by || null,
  approved_by_name: row?.approved_by_name || null,
  approved_at: row?.approved_at ? new Date(row.approved_at).toISOString() : null,
  can_team_lead_approve: rights.canTeamLeadApprove || rights.canHeadApprove,
  can_head_approve: rights.canHeadApprove,
  is_subtask: rights.isSubtask,
});

const readApprovalRow = async (taskId: string): Promise<IApprovalRow | undefined> => {
  const result = await db.query(
    `SELECT t.approval_state,
            t.approved_by,
            (SELECT u.name FROM users u WHERE u.id = t.approved_by) AS approved_by_name,
            t.approved_at
     FROM tasks t
     WHERE t.id = $1::UUID`,
    [taskId]
  );
  return result.rows[0] as IApprovalRow | undefined;
};

/** The approval of a task and what the user may do with it. Null when the task does not exist. */
export const getTaskApproval = async (userId: string, taskId: string): Promise<ITaskApprovalView | null> => {
  const rights = await getTaskApprovalRights(userId, taskId);
  if (!rights.projectId) return null;
  return toView(taskId, rights, await readApprovalRow(taskId), await readGateInfo(taskId));
};

/** The done status to complete into: the requested one when it is a done status of the project, else the first. */
const resolveDoneStatusId = async (projectId: string, requested?: string | null): Promise<string | null> => {
  const result = await db.query(
    `SELECT ts.id
     FROM task_statuses ts
            JOIN sys_task_status_categories cat ON cat.id = ts.category_id
     WHERE ts.project_id = $1::UUID
       AND cat.is_done IS TRUE
     ORDER BY (ts.id = $2::UUID) DESC, ts.sort_order
     LIMIT 1`,
    [projectId, requested || null]
  );
  const id = (result.rows[0] as { id: string } | undefined)?.id || null;
  if (requested && id !== requested) return null;
  return id;
};

interface ICompletionResult {
  completed: boolean;
  statusId: string | null;
  blocker: CompletionBlocker | null;
  phaseAssigneeName: string | null;
}

/** Moves an approved task to a done status through the same steps as the status handlers. */
const completeTask = async (
  userId: string,
  taskId: string,
  projectId: string,
  statusId: string,
  socketId?: string | null
): Promise<ICompletionResult> => {
  const blocked = (blocker: CompletionBlocker, phaseAssigneeName: string | null = null): ICompletionResult => ({
    completed: false,
    statusId: null,
    blocker,
    phaseAssigneeName,
  });

  if (!(await TasksControllerV2.checkForCompletedDependencies(taskId, statusId))) {
    return blocked(COMPLETION_BLOCKERS.DEPENDENCIES);
  }
  const phaseGuard = await checkPhaseCompletionGuard(userId, taskId, statusId);
  if (phaseGuard.blocked) return blocked(COMPLETION_BLOCKERS.PHASE_ASSIGNEE, phaseGuard.blockerName);

  const before = await db.query("SELECT status_id, progress_value FROM tasks WHERE id = $1::UUID", [taskId]);
  const previous = before.rows[0] as { status_id: string; progress_value: number | null } | undefined;

  // Updates the status, sets completed_at and notifies the task members.
  await TasksController.notifyStatusChange(userId, taskId, statusId);

  const after = await db.query("SELECT status_id, completed_at FROM tasks WHERE id = $1::UUID", [taskId]);
  const current = after.rows[0] as { status_id: string; completed_at: Date | null } | undefined;
  if (current?.status_id !== statusId) return { completed: false, statusId: null, blocker: null, phaseAssigneeName: null };

  if (previous?.progress_value !== 100) {
    await db.query("UPDATE tasks SET progress_value = 100, manual_progress = TRUE WHERE id = $1::UUID", [taskId]);
  }

  insertToActivityLogs({
    task_id: taskId,
    attribute_type: "status",
    user_id: userId,
    log_type: "update",
    old_value: previous?.status_id || null,
    new_value: statusId,
  });
  try {
    await recordTaskStatusHistory({
      taskId,
      newStatusId: statusId,
      previousStatusId: previous?.status_id,
      changedBy: userId,
    });
  } catch (error) {
    log_error(error);
  }

  const [colors, nameResult, info] = await Promise.all([
    TasksControllerV2.getTaskStatusColor(statusId),
    db.query("SELECT name FROM task_statuses WHERE id = $1::UUID", [statusId]),
    TasksControllerV2.getTaskCompleteRatio(taskId),
  ]);
  IO.emitToProjectRoom(projectId, SocketEvents.TASK_STATUS_CHANGE, {
    id: taskId,
    parent_task: null,
    status_id: statusId,
    status_name: (nameResult.rows[0] as { name: string } | undefined)?.name,
    color_code: `${colors.color_code}${TASK_STATUS_COLOR_ALPHA}`,
    color_code_dark: colors.color_code_dark,
    complete_ratio: info?.ratio,
    completed_count: info?.total_completed,
    total_tasks_count: info?.total_tasks,
    completed_at: current.completed_at,
    statusCategory: { is_todo: false, is_doing: false, is_done: true },
    completed_deps: true,
  });
  IO.emitToProjectRoom(
    projectId,
    SocketEvents.PROJECT_UPDATES_AVAILABLE,
    {},
    socketId ? { excludeSocketId: socketId } : undefined
  );

  return { completed: true, statusId, blocker: null, phaseAssigneeName: null };
};

/**
 * Sets the approval of a parent task, optionally completing it in the same step.
 * Taking an approval away from a task that is already done does NOT reopen it.
 */
export const setTaskApproval = async (input: ISetTaskApprovalInput): Promise<ISetTaskApprovalResult> => {
  const { userId, taskId, markDone = false } = input;
  const rights = await getTaskApprovalRights(userId, taskId);
  if (!rights.projectId) return { error: TASK_APPROVAL_ERRORS.NOT_FOUND };
  if (rights.isSubtask) return { error: TASK_APPROVAL_ERRORS.SUBTASK };

  let state: TaskApprovalState;
  if (input.state === undefined || input.state === null) {
    if (!markDone) return { error: TASK_APPROVAL_ERRORS.INVALID_STATE };
    // "Approve and mark done" keeps an existing approval, otherwise gives the highest one the user holds.
    if (isApprovedState(rights.approvalState)) state = rights.approvalState;
    else state = rights.canHeadApprove ? TASK_APPROVAL_STATES.HEAD_APPROVED : TASK_APPROVAL_STATES.TEAM_LEAD_APPROVED;
  } else if (isTaskApprovalState(input.state)) {
    state = input.state;
  } else {
    return { error: TASK_APPROVAL_ERRORS.INVALID_STATE };
  }
  if (markDone && !isApprovedState(state)) return { error: TASK_APPROVAL_ERRORS.INVALID_STATE };

  if (!canChangeApprovalTo(rights, state)) return { error: TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN };

  let doneStatusId: string | null = null;
  if (markDone) {
    doneStatusId = await resolveDoneStatusId(rights.projectId, input.statusId);
    if (!doneStatusId) return { error: TASK_APPROVAL_ERRORS.INVALID_STATUS };
    // Subtasks first: nothing is approved "for done" while subtasks are still open.
    const subtaskBlocker: IDoneBlocker | null = await getDoneBlocker(taskId, doneStatusId, { ignoreApproval: true });
    if (subtaskBlocker?.reason === DONE_BLOCKER_REASONS.SUBTASKS) {
      return {
        error: TASK_RESTRICTION_CODES.SUBTASKS_OPEN,
        open_subtasks: subtaskBlocker.openSubtasks,
        total_subtasks: subtaskBlocker.totalSubtasks,
      };
    }
  }

  if (state !== rights.approvalState) {
    const approved = isApprovedState(state);
    await db.query(
      `UPDATE tasks
       SET approval_state = $2,
           approved_by    = CASE WHEN $3::BOOLEAN THEN $4::UUID END,
           approved_at    = CASE WHEN $3::BOOLEAN THEN NOW() END
       WHERE id = $1::UUID`,
      [taskId, state, approved, userId]
    );
    insertToActivityLogs({
      task_id: taskId,
      attribute_type: APPROVAL_ACTIVITY_ATTRIBUTE,
      user_id: userId,
      log_type: "update",
      old_value: rights.approvalState,
      new_value: state,
      prev_string: rights.approvalState,
      next_string: state,
    });
  }

  const approval = toView(
    taskId,
    { ...rights, approvalState: state },
    await readApprovalRow(taskId),
    await readGateInfo(taskId)
  );
  IO.emitToProjectRoom(rights.projectId, SocketEvents.TASK_APPROVAL_CHANGE, {
    task_id: taskId,
    project_id: rights.projectId,
    approval_state: approval.approval_state,
    approved_by: approval.approved_by,
    approved_by_name: approval.approved_by_name,
    approved_at: approval.approved_at,
  });

  if (!markDone || !doneStatusId) return { approval, completed: false, status_id: null, completion_blocker: null };

  const completion = await completeTask(userId, taskId, rights.projectId, doneStatusId, input.socketId);
  return {
    approval,
    completed: completion.completed,
    status_id: completion.statusId,
    completion_blocker: completion.blocker,
    phase_assignee_name: completion.phaseAssigneeName,
  };
};
