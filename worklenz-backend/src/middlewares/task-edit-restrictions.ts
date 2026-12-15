import { NextFunction } from "express";

import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import {
  clearRestrictedCreationFields,
  getAssigneesOutsideOwnTeamForTasks,
  getAssigneesOutsideOwnTeamInProject,
  isMemberFieldEditRestricted,
  isMemberFieldEditRestrictedForTasks,
  isNewTaskBlockedByApproval,
  rejectRestrictedFieldChange,
  rejectBlockedCompletion,
  RestrictedTaskField,
  RESTRICTED_TASK_FIELDS,
  sendAssigneeOutsideTeamResponse,
  sendRestrictionResponse,
  TASK_RESTRICTION_CODES,
  toAssigneeIds,
} from "../shared/task-edit-restrictions";

/**
 * Express guards for the member task-field restrictions and the approval gate
 * (shared/task-edit-restrictions.ts). They run after the access middlewares of a route.
 */

type TaskIdsResolver = (req: IWorkLenzRequest) => Array<string | null | undefined>;
type ValueResolver = (req: IWorkLenzRequest) => string | null | undefined;

interface IBulkTaskRef {
  id?: string;
}

/** Task ids of a bulk body (`tasks` is an array of ids, or of `{ id }` after mapTasksToBulkUpdate). */
export const bulkTaskIds: TaskIdsResolver = req => {
  const tasks: unknown = req.body?.tasks;
  if (!Array.isArray(tasks)) return [];
  return (tasks as Array<string | IBulkTaskRef>).map(task => (typeof task === "string" ? task : task?.id));
};

export const paramTaskId = (name = "id"): TaskIdsResolver => req => [req.params?.[name]];
export const bodyTaskId = (name = "task_id"): TaskIdsResolver => req => [req.body?.[name]];

/** A: refuse the request when the user may not change this field on these tasks. */
export const denyRestrictedTaskField = (field: RestrictedTaskField, resolveTaskIds: TaskIdsResolver) =>
  async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    const denied = await rejectRestrictedFieldChange(res, req.user?.id, resolveTaskIds(req), field);
    if (denied) return denied;
    return next();
  };

/**
 * D: refuse the request when a Team Lead / Head assigns these tasks to someone outside their own team.
 * Runs after denyRestrictedTaskField(ASSIGNEES).
 */
export const denyAssigneesOutsideOwnTeam = (
  resolveTaskIds: TaskIdsResolver,
  resolveMemberIds: (req: IWorkLenzRequest) => string[]
) =>
  async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    const outside = await getAssigneesOutsideOwnTeamForTasks(req.user?.id, resolveTaskIds(req), resolveMemberIds(req));
    if (outside.length) return sendAssigneeOutsideTeamResponse(res, req.user?.id, outside);
    return next();
  };

/** Members of a bulk assign body (`members` is an array of `{ id }`). */
export const bulkMemberIds = (req: IWorkLenzRequest): string[] => toAssigneeIds(req.body?.members);

/** B + B2: refuse the request when it would complete a task with open subtasks or without approval. */
export const denyBlockedCompletion = (resolveTaskIds: TaskIdsResolver, resolveStatusId: ValueResolver) =>
  async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    const denied = await rejectBlockedCompletion(res, req.user?.id, resolveTaskIds(req), resolveStatusId(req));
    if (denied) return denied;
    return next();
  };

/** PUT /tasks/:id/group (list/board drag): priority and phase are restricted fields, status is gated. */
export const guardTaskGroupChange = async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
  const taskId = req.params?.id;
  const groupType: unknown = req.body?.group_type;
  if (groupType === "priority" || groupType === "phase") {
    const field = groupType === "priority" ? RESTRICTED_TASK_FIELDS.PRIORITY : RESTRICTED_TASK_FIELDS.PHASE;
    const denied = await rejectRestrictedFieldChange(res, req.user?.id, [taskId], field);
    if (denied) return denied;
  }
  if (groupType === "status") {
    const denied = await rejectBlockedCompletion(res, req.user?.id, [taskId], req.body?.group_value);
    if (denied) return denied;
  }
  return next();
};

/**
 * Task creation: a restricted Member keeps the defaults (dates, assignees and labels are dropped from
 * the body), and nobody creates a parent task directly in a "done" status while approval is required.
 */
export const guardTaskCreation = (projectField = "project_id", statusField = "status_id") =>
  async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const projectId = (body[projectField] ?? req.params?.[projectField]) as string | undefined;
    await clearRestrictedCreationFields(req.user?.id, projectId, body);
    // D: a Team Lead / Head only creates tasks for themselves and their own team.
    const outside = await getAssigneesOutsideOwnTeamInProject(req.user?.id, projectId, [
      ...toAssigneeIds(body.assignees),
      ...toAssigneeIds(body.assignee_id),
    ]);
    if (outside.length) return sendAssigneeOutsideTeamResponse(res, req.user?.id, outside);
    const statusId = body[statusField] as string | undefined;
    const parentTaskId = (body.parent_task_id ?? body.parentTaskId) as string | undefined;
    if (await isNewTaskBlockedByApproval(projectId, statusId, parentTaskId)) {
      return sendRestrictionResponse(res, req.user?.id, TASK_RESTRICTION_CODES.APPROVAL_REQUIRED);
    }
    return next();
  };

/** Task duplication by a restricted Member: the copy never takes the dates, assignees or labels. */
export const guardTaskDuplicate = async (req: IWorkLenzRequest, _res: IWorkLenzResponse, next: NextFunction) => {
  const projectId = (req.body?.destination_project_id || req.body?.project_id) as string | undefined;
  if (await isMemberFieldEditRestricted(req.user?.id, projectId)) {
    req.body.options = { ...(req.body.options || {}), dates: false, assignees: false, labels: false };
  }
  return next();
};

interface ICurrentTaskFields {
  start_date: Date | string | null;
  end_date: Date | string | null;
  priority_id: string | null;
  assignees: string[] | null;
  labels: string[] | null;
}

const sameInstant = (next: unknown, current: Date | string | null): boolean => {
  const nextTime = next === null || next === undefined || next === "" ? null : new Date(next as string).getTime();
  const currentTime = current === null ? null : new Date(current).getTime();
  if (nextTime !== null && Number.isNaN(nextTime)) return false;
  return nextTime === currentTime;
};

const sameSet = (next: string[], current: string[]): boolean =>
  next.length === current.length && next.every(value => current.includes(value));

interface ILabelRef {
  name?: string;
}

/**
 * PUT /tasks/:id (update_task rewrites dates, priority, assignees and labels from the body): a
 * restricted Member may only send the values the task already has. Status is gated by the approval.
 */
export const guardTaskUpdate = async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
  const taskId = req.params?.id;
  const userId = req.user?.id;
  const body = (req.body || {}) as Record<string, unknown>;

  const blocked = await rejectBlockedCompletion(res, userId, [taskId], body.status_id as string | undefined);
  if (blocked) return blocked;

  if (!(await isMemberFieldEditRestrictedForTasks(userId, [taskId]))) {
    // D: a Team Lead / Head may only ADD people of their own team; those already on the task stay.
    const requested = toAssigneeIds(body.assignees);
    if (requested.length) {
      const currentAssignees = await db.query(
        `SELECT ta.team_member_id::TEXT AS id FROM tasks_assignees ta WHERE ta.task_id = $1::UUID`,
        [taskId]
      );
      const already = new Set((currentAssignees.rows as Array<{ id: string }>).map(row => row.id));
      const outside = await getAssigneesOutsideOwnTeamForTasks(
        userId,
        [taskId],
        requested.filter(id => !already.has(id))
      );
      if (outside.length) return sendAssigneeOutsideTeamResponse(res, userId, outside);
    }
    return next();
  }

  const result = await db.query(
    `SELECT t.start_date,
            t.end_date,
            t.priority_id,
            ARRAY(SELECT ta.team_member_id::TEXT FROM tasks_assignees ta WHERE ta.task_id = t.id) AS assignees,
            ARRAY(SELECT LOWER(TRIM(tl.name))
                  FROM task_labels tla
                         JOIN team_labels tl ON tl.id = tla.label_id
                  WHERE tla.task_id = t.id) AS labels
     FROM tasks t
     WHERE t.id = $1::UUID`,
    [taskId]
  );
  const current = result.rows[0] as ICurrentTaskFields | undefined;
  const deny = (field: RestrictedTaskField) =>
    sendRestrictionResponse(res, userId, TASK_RESTRICTION_CODES.FIELD_RESTRICTED, { field });
  if (!current) return deny(RESTRICTED_TASK_FIELDS.DATES);

  if (!sameInstant(body.start, current.start_date) || !sameInstant(body.end, current.end_date)) {
    return deny(RESTRICTED_TASK_FIELDS.DATES);
  }
  if ((body.priority_id || null) !== (current.priority_id || null)) return deny(RESTRICTED_TASK_FIELDS.PRIORITY);

  const nextAssignees = Array.isArray(body.assignees) ? (body.assignees as unknown[]).map(String) : [];
  if (!sameSet(nextAssignees, current.assignees || [])) return deny(RESTRICTED_TASK_FIELDS.ASSIGNEES);

  // Labels are only rewritten when the request is not "inline".
  const isInline = String(body.inline) === "true";
  if (!isInline) {
    const nextLabels = (Array.isArray(body.labels) ? (body.labels as Array<string | ILabelRef>) : [])
      .map(label => (typeof label === "string" ? label : label?.name || "").trim().toLowerCase());
    if (!sameSet(nextLabels, current.labels || [])) return deny(RESTRICTED_TASK_FIELDS.LABELS);
  }

  return next();
};
