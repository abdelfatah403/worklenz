import { Socket } from "socket.io";

import db from "../config/db";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import { SocketEvents } from "../socket.io/events";
import { I18nHelper } from "./i18n-helper";
import { getMyTeamMemberIds } from "./my-team-scope";
import { log_error } from "./utils";

/**
 * Member task-field restrictions (A) and the approval gate before Done (B/C).
 *
 * A. When organizations.members_cannot_edit_task_fields is ON (default), a Member may not change a
 *    task's dates (start, due date, due time), assignees (self-assign included), labels, phase or
 *    priority. Not restricted: Owners, Admins, Team Leads (workspace role), Heads (anyone an active
 *    member reports to through team_members.reports_to_member_id) and the project's Project Managers
 *    (project access level PROJECT_MANAGER or ADMIN). Phase-only assignees and people under an access
 *    override act as Members, so they are restricted unless they hold one of those roles. Guests are
 *    never managers.
 *
 * B. When organizations.require_approval_before_done is ON (default), a parent task can only move INTO a
 *    status of the "done" category when its approval_state is team_lead_approved or head_approved. This
 *    applies to everyone (Admins and Owners too). Subtasks are not gated: approvals are per parent task.
 *
 * B2. When organizations.parent_done_requires_subtasks_done is ON (default), a task that has subtasks can
 *    only move INTO a done status once all its subtasks are done (recursively; archived and trashed
 *    subtasks are ignored). This check comes first, then the approval. Reopening a subtask of a done
 *    parent is allowed and does not reopen the parent.
 *
 * C. Who may change the approval (getTaskApprovalRights): never a plain Member, never the task's own
 *    assignee unless Admin/Owner/Project Manager.
 *
 * D. When organizations.leads_assign_own_team_only is ON (the default; an Owner/Admin can switch it off), a Team Lead (workspace role) or a
 *    Head (anyone an active member reports to) may only ASSIGN a task to themselves and to the people who
 *    report to them, directly or through other members (team_members.reports_to_member_id, the hierarchy
 *    of Settings > Team hierarchy and Home > My Team). It applies in every project, also where they are
 *    Project Manager. Owners and Admins are not limited, and neither is a Project Manager who is not a
 *    Team Lead or Head. Unassigning is not limited, and people already on a task stay on it.
 *
 * Every user-facing path that changes those fields calls this module (socket handlers, HTTP endpoints,
 * bulk actions, board/list drag, Gantt/schedule drags, task creation). System writes (template apply,
 * TeamLogger sync, GitHub automation, recurring tasks, the auto start-date trigger, phase auto-assign,
 * the deadline job, imports) do not call it and are therefore exempt.
 *
 * The checks fail CLOSED: when the policy cannot be read the change is refused.
 */

export const RESTRICTED_TASK_FIELDS = {
  DATES: "dates",
  ASSIGNEES: "assignees",
  LABELS: "labels",
  PHASE: "phase",
  PRIORITY: "priority",
} as const;

export type RestrictedTaskField = (typeof RESTRICTED_TASK_FIELDS)[keyof typeof RESTRICTED_TASK_FIELDS];

export const TASK_RESTRICTION_CODES = {
  FIELD_RESTRICTED: "MEMBER_FIELD_RESTRICTED",
  APPROVAL_REQUIRED: "APPROVAL_REQUIRED",
  SUBTASKS_OPEN: "SUBTASKS_OPEN",
  APPROVAL_FORBIDDEN: "APPROVAL_FORBIDDEN",
  /** A phase-only assignee tried to create a task outside the phases they are assigned to. */
  PHASE_CREATE_FORBIDDEN: "PHASE_CREATE_FORBIDDEN",
  /** D: a Team Lead / Head tried to assign a task to someone who does not report to them. */
  ASSIGNEE_OUTSIDE_TEAM: "ASSIGNEE_OUTSIDE_TEAM",
} as const;

export type TaskRestrictionCode = (typeof TASK_RESTRICTION_CODES)[keyof typeof TASK_RESTRICTION_CODES];

export const TASK_APPROVAL_STATES = {
  NONE: "none",
  PENDING: "pending",
  TEAM_LEAD_APPROVED: "team_lead_approved",
  HEAD_APPROVED: "head_approved",
  REJECTED: "rejected",
} as const;

export type TaskApprovalState = (typeof TASK_APPROVAL_STATES)[keyof typeof TASK_APPROVAL_STATES];

export const TASK_APPROVAL_STATE_VALUES: TaskApprovalState[] = Object.values(TASK_APPROVAL_STATES);

export const isTaskApprovalState = (value: unknown): value is TaskApprovalState =>
  typeof value === "string" && (TASK_APPROVAL_STATE_VALUES as string[]).includes(value);

export const isApprovedState = (value: unknown): boolean =>
  value === TASK_APPROVAL_STATES.TEAM_LEAD_APPROVED || value === TASK_APPROVAL_STATES.HEAD_APPROVED;

/** English fallbacks; the translated text comes from the `notifications` namespace. */
const RESTRICTION_MESSAGES: Record<TaskRestrictionCode, { key: string; fallback: string }> = {
  [TASK_RESTRICTION_CODES.FIELD_RESTRICTED]: {
    key: "notifications:taskFieldRestricted",
    fallback: "Only team leads and managers can change this",
  },
  [TASK_RESTRICTION_CODES.APPROVAL_REQUIRED]: {
    key: "notifications:taskApprovalRequired",
    fallback: "Needs Team Lead or Head approval",
  },
  [TASK_RESTRICTION_CODES.SUBTASKS_OPEN]: {
    key: "notifications:taskSubtasksOpen",
    fallback: "Finish all subtasks first ({{open}} of {{total}} still open)",
  },
  [TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN]: {
    key: "notifications:taskApprovalForbidden",
    fallback: "You cannot change the approval of this task",
  },
  [TASK_RESTRICTION_CODES.PHASE_CREATE_FORBIDDEN]: {
    key: "notifications:taskCreateOutsidePhases",
    fallback: "You can only create tasks in the phases you are assigned to",
  },
  [TASK_RESTRICTION_CODES.ASSIGNEE_OUTSIDE_TEAM]: {
    key: "notifications:taskAssigneeOutsideTeam",
    fallback: "You can only assign tasks to members of your own team",
  },
};

/** Same recursion depth limit as the `team_lead_managed_members` view and Home > My Team. */
const MAX_HIERARCHY_DEPTH = 10;

const interpolate = (text: string, params: Record<string, string | number>): string =>
  text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => (name in params ? String(params[name]) : match));

/** The restriction message in the user's language (English when it cannot be resolved). */
export const getRestrictionMessage = async (
  userId: string | null | undefined,
  code: TaskRestrictionCode,
  params: Record<string, string | number> = {}
): Promise<string> => {
  const { key, fallback } = RESTRICTION_MESSAGES[code];
  try {
    const locale = await I18nHelper.getUserLanguage(userId);
    const translated = I18nHelper.translate(key, locale, params);
    if (translated && translated !== key && translated !== key.split(":")[1]) return translated;
  } catch (error) {
    log_error(error);
  }
  return interpolate(fallback, params);
};

export interface ITaskPolicy {
  /** Setting A is on for the project's organization. */
  membersCannotEditFields: boolean;
  /** Setting B is on for the project's organization. */
  requireApprovalBeforeDone: boolean;
  /** Setting B2 is on for the project's organization. */
  parentDoneRequiresSubtasksDone: boolean;
  /** Owner / Admin of the team, or Project Manager of this project. */
  isManager: boolean;
  /** Owner / Admin / Team Lead / Head / Project Manager: not limited by A. */
  isLeadOrManager: boolean;
  /** A applies to this user on this project. */
  isFieldRestricted: boolean;
  /** Setting D is on for the project's organization. */
  leadsAssignOwnTeamOnly: boolean;
  /** D applies to this user: a Team Lead / Head who is not an Owner or Admin. */
  isAssignmentLimitedToOwnTeam: boolean;
  /** The user's member row on the project's team (null when they have none). */
  teamMemberId: string | null;
  /** The project's team. */
  teamId: string | null;
}

/** Everything refused: used when the policy cannot be read. */
const CLOSED_POLICY: ITaskPolicy = {
  membersCannotEditFields: true,
  requireApprovalBeforeDone: true,
  parentDoneRequiresSubtasksDone: true,
  isManager: false,
  isLeadOrManager: false,
  isFieldRestricted: true,
  leadsAssignOwnTeamOnly: true,
  isAssignmentLimitedToOwnTeam: true,
  teamMemberId: null,
  teamId: null,
};

/**
 * Owner or Admin of the team, from `roles r`. The Team Lead role also carries roles.admin_role, so the
 * role name decides: a Team Lead is not an Admin here.
 */
const IS_ADMIN_OR_OWNER_ROLE_SQL = `(
  r.owner IS TRUE
  OR (r.admin_role IS TRUE AND LOWER(TRIM(r.name)) NOT IN ('team lead', 'teamlead'))
)`;

/**
 * The user's role facts on a project's team. Expects `p` (projects) in scope and `$1` = user id.
 * leads_assign_own_team_only is read through TO_JSONB so that this query, which every task edit depends
 * on, keeps working (rule D on, the default) on a database where its migration has not run yet.
 * The workspace role is read from the member row itself, so a phase-only assignee or a person under
 * an access override keeps their real role (a Team Lead stays a Team Lead).
 */
const POLICY_COLUMNS_SQL = `
  COALESCE(o.members_cannot_edit_task_fields, TRUE) AS members_cannot_edit_fields,
  COALESCE(o.require_approval_before_done, TRUE)    AS require_approval,
  COALESCE(o.parent_done_requires_subtasks_done, TRUE) AS require_subtasks_done,
  COALESCE((TO_JSONB(o) ->> 'leads_assign_own_team_only')::BOOLEAN, TRUE) AS leads_assign_own_team_only,
  p.team_id                                         AS team_id,
  me.id                                             AS team_member_id,
  COALESCE(me.is_guest, FALSE)                      AS is_guest,
  COALESCE(me.is_admin_or_owner, FALSE) OR (tm_owner.user_id = $1) AS is_admin_or_owner,
  COALESCE(LOWER(TRIM(me.role_name)) IN ('team lead', 'teamlead'), FALSE) AS is_team_lead,
  COALESCE(me.has_reports, FALSE)                   AS has_reports,
  COALESCE(me.is_project_manager, FALSE)            AS is_project_manager
`;

const POLICY_JOINS_SQL = `
  JOIN teams tm_owner ON tm_owner.id = p.team_id
  LEFT JOIN organizations o ON o.user_id = tm_owner.user_id
  LEFT JOIN LATERAL (
    SELECT tm.id,
           tm.is_guest,
           ${IS_ADMIN_OR_OWNER_ROLE_SQL} AS is_admin_or_owner,
           r.name AS role_name,
           EXISTS (
             SELECT 1 FROM team_members rep
             WHERE rep.reports_to_member_id = tm.id
               AND rep.team_id = tm.team_id
               AND rep.active IS TRUE
           ) AS has_reports,
           EXISTS (
             SELECT 1
             FROM project_members pm
                    JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
             WHERE pm.project_id = p.id
               AND pm.team_member_id = tm.id
               AND pal.key IN ('PROJECT_MANAGER', 'ADMIN')
           ) AS is_project_manager
    FROM team_members tm
           JOIN roles r ON r.id = tm.role_id
    WHERE tm.team_id = p.team_id
      AND tm.user_id = $1
      AND tm.active IS TRUE
    ORDER BY tm.created_at
    LIMIT 1
  ) me ON TRUE
`;

interface IPolicyRow {
  members_cannot_edit_fields: boolean;
  require_approval: boolean;
  require_subtasks_done: boolean;
  leads_assign_own_team_only?: boolean;
  team_id?: string | null;
  team_member_id: string | null;
  is_guest: boolean;
  is_admin_or_owner: boolean;
  is_team_lead: boolean;
  has_reports: boolean;
  is_project_manager: boolean;
}

const toPolicy = (row: IPolicyRow | undefined): ITaskPolicy => {
  if (!row) return CLOSED_POLICY;
  const isGuest = row.is_guest === true;
  const isAdminOrOwner = row.is_admin_or_owner === true;
  const isProjectManager = !isGuest && row.is_project_manager === true;
  const isManager = isAdminOrOwner || isProjectManager;
  const isLeadOrManager =
    isManager || (!isGuest && !!row.team_member_id && (row.is_team_lead === true || row.has_reports === true));
  const membersCannotEditFields = row.members_cannot_edit_fields !== false;
  const leadsAssignOwnTeamOnly = row.leads_assign_own_team_only !== false;
  const isLeadOrHead = !isGuest && !!row.team_member_id && (row.is_team_lead === true || row.has_reports === true);
  return {
    membersCannotEditFields,
    requireApprovalBeforeDone: row.require_approval !== false,
    parentDoneRequiresSubtasksDone: row.require_subtasks_done !== false,
    isManager,
    isLeadOrManager,
    isFieldRestricted: membersCannotEditFields && !isLeadOrManager,
    leadsAssignOwnTeamOnly,
    isAssignmentLimitedToOwnTeam: leadsAssignOwnTeamOnly && !isAdminOrOwner && isLeadOrHead,
    teamMemberId: row.team_member_id || null,
    teamId: row.team_id || null,
  };
};

/** Policy of a user on one project. */
export const getProjectTaskPolicy = async (
  userId: string | null | undefined,
  projectId: string | null | undefined
): Promise<ITaskPolicy> => {
  if (!userId || !projectId) return CLOSED_POLICY;
  try {
    const result = await db.query(
      `SELECT ${POLICY_COLUMNS_SQL}
       FROM projects p
       ${POLICY_JOINS_SQL}
       WHERE p.id = $2::UUID
       LIMIT 1`,
      [userId, projectId]
    );
    return toPolicy(result.rows[0] as IPolicyRow | undefined);
  } catch (error) {
    log_error(error);
    return CLOSED_POLICY;
  }
};

/** Policy of a user on the project that owns a task. */
export const getTaskPolicy = async (
  userId: string | null | undefined,
  taskId: string | null | undefined
): Promise<ITaskPolicy> => {
  if (!userId || !taskId) return CLOSED_POLICY;
  try {
    const result = await db.query(
      `SELECT ${POLICY_COLUMNS_SQL}
       FROM tasks t
              JOIN projects p ON p.id = t.project_id
       ${POLICY_JOINS_SQL}
       WHERE t.id = $2::UUID
       LIMIT 1`,
      [userId, taskId]
    );
    return toPolicy(result.rows[0] as IPolicyRow | undefined);
  } catch (error) {
    log_error(error);
    return CLOSED_POLICY;
  }
};

/** A: the user may not change dates/assignees/labels/phase/priority in this project. */
export const isMemberFieldEditRestricted = async (
  userId: string | null | undefined,
  projectId: string | null | undefined
): Promise<boolean> => (await getProjectTaskPolicy(userId, projectId)).isFieldRestricted;

/** A, resolved from a task. */
export const isMemberFieldEditRestrictedForTask = async (
  userId: string | null | undefined,
  taskId: string | null | undefined
): Promise<boolean> => (await getTaskPolicy(userId, taskId)).isFieldRestricted;

const toIdList = (ids: Array<string | null | undefined>): string[] =>
  [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];

/** A for bulk actions: restricted when the user is restricted on the project of ANY of the tasks. */
export const isMemberFieldEditRestrictedForTasks = async (
  userId: string | null | undefined,
  taskIds: Array<string | null | undefined>
): Promise<boolean> => {
  const ids = toIdList(taskIds);
  if (!userId) return true;
  if (!ids.length) return false;
  try {
    const result = await db.query(
      `SELECT ${POLICY_COLUMNS_SQL}
       FROM (SELECT DISTINCT project_id FROM tasks WHERE id = ANY ($2::UUID[])) tp
              JOIN projects p ON p.id = tp.project_id
       ${POLICY_JOINS_SQL}`,
      [userId, ids]
    );
    if (!result.rows.length) return true;
    return (result.rows as IPolicyRow[]).some(row => toPolicy(row).isFieldRestricted);
  } catch (error) {
    log_error(error);
    return true;
  }
};

export interface ITaskGroupUpdate {
  task_id: string;
  priority_id?: string | null;
  phase_id?: string | null;
}

/**
 * Whether a drag payload really changes the priority or the phase of one of its tasks (reordering
 * inside a group sends the unchanged values, and that is not a field change).
 */
export const changesPriorityOrPhase = async (updates: ITaskGroupUpdate[]): Promise<boolean> => {
  const relevant = updates.filter(update => update.task_id && (update.priority_id || update.phase_id));
  if (!relevant.length) return false;
  try {
    const result = await db.query(
      `SELECT t.id, t.priority_id, tp.phase_id
       FROM tasks t
              LEFT JOIN task_phase tp ON tp.task_id = t.id
       WHERE t.id = ANY ($1::UUID[])`,
      [toIdList(relevant.map(update => update.task_id))]
    );
    const current = new Map(
      (result.rows as Array<{ id: string; priority_id: string | null; phase_id: string | null }>).map(row => [row.id, row])
    );
    return relevant.some(update => {
      const row = current.get(update.task_id);
      if (!row) return true;
      return (
        (!!update.priority_id && update.priority_id !== row.priority_id) ||
        (!!update.phase_id && update.phase_id !== row.phase_id)
      );
    });
  } catch (error) {
    log_error(error);
    return true;
  }
};

/** Fields of a creation payload a restricted Member may not set (they keep the defaults). */
const CREATION_FIELDS_CLEARED_FOR_MEMBERS = [
  "start_date",
  "end_date",
  "start",
  "end",
  "due_time",
  "assignees",
  "assignee_id",
  "labels",
] as const;

/**
 * Task creation by a restricted Member: the task is created (when their permissions allow creating at
 * all), but dates, assignees and labels are dropped from the payload. Priority and phase are kept:
 * they come from the group the task is created in. Returns TRUE when something was dropped.
 */
export const clearRestrictedCreationFields = async (
  userId: string | null | undefined,
  projectId: string | null | undefined,
  body: Record<string, unknown>
): Promise<boolean> => {
  if (!(await isMemberFieldEditRestricted(userId, projectId))) return false;
  let cleared = false;
  for (const field of CREATION_FIELDS_CLEARED_FOR_MEMBERS) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (!value.length) continue;
      body[field] = [];
    } else {
      body[field] = null;
    }
    cleared = true;
  }
  return cleared;
};

export const DONE_BLOCKER_REASONS = {
  SUBTASKS: "subtasks",
  APPROVAL: "approval",
} as const;

export type DoneBlockerReason = (typeof DONE_BLOCKER_REASONS)[keyof typeof DONE_BLOCKER_REASONS];

export interface IDoneBlocker {
  taskId: string;
  reason: DoneBlockerReason;
  /** Subtasks (all levels, archived/trashed ignored) that are not done yet. */
  openSubtasks: number;
  totalSubtasks: number;
}

export interface IDoneGateState {
  taskId: string;
  isSubtask: boolean;
  isDone: boolean;
  openSubtasks: number;
  totalSubtasks: number;
  approvalState: TaskApprovalState;
  requireApproval: boolean;
  requireSubtasksDone: boolean;
}

interface IDoneGateRow {
  id: string;
  is_subtask: boolean;
  is_done: boolean;
  approval_state: string;
  require_approval: boolean;
  require_subtasks_done: boolean;
  open_subtasks: string | number;
  total_subtasks: string | number;
}

/**
 * Done-gate facts for a list of tasks. `$1` task ids, `$2` task ids that count as done already (the
 * other tasks of a bulk move to done), may be empty.
 */
const DONE_GATE_SQL = `
  WITH RECURSIVE descendants (root_id, id, level) AS (
    SELECT c.parent_task_id, c.id, 1
    FROM tasks c
    WHERE c.parent_task_id = ANY ($1::UUID[])
      AND c.archived IS NOT TRUE
      AND c.deleted_at IS NULL
    UNION ALL
    SELECT d.root_id, c.id, d.level + 1
    FROM descendants d
           JOIN tasks c ON c.parent_task_id = d.id
    WHERE c.archived IS NOT TRUE
      AND c.deleted_at IS NULL
      AND d.level < 20
  ),
  counts AS (
    SELECT d.root_id,
           COUNT(*) AS total_subtasks,
           COUNT(*) FILTER (
             WHERE COALESCE(cat.is_done, FALSE) IS FALSE
               AND NOT (d.id = ANY ($2::UUID[]))
           ) AS open_subtasks
    FROM descendants d
           JOIN tasks c ON c.id = d.id
           LEFT JOIN task_statuses ts ON ts.id = c.status_id
           LEFT JOIN sys_task_status_categories cat ON cat.id = ts.category_id
    GROUP BY d.root_id
  )
  SELECT t.id,
         (t.parent_task_id IS NOT NULL) AS is_subtask,
         COALESCE(cur_cat.is_done, FALSE) AS is_done,
         t.approval_state,
         COALESCE(o.require_approval_before_done, TRUE) AS require_approval,
         COALESCE(o.parent_done_requires_subtasks_done, TRUE) AS require_subtasks_done,
         COALESCE(counts.open_subtasks, 0) AS open_subtasks,
         COALESCE(counts.total_subtasks, 0) AS total_subtasks
  FROM tasks t
         JOIN projects p ON p.id = t.project_id
         JOIN teams tm_owner ON tm_owner.id = p.team_id
         LEFT JOIN organizations o ON o.user_id = tm_owner.user_id
         LEFT JOIN task_statuses cur_ts ON cur_ts.id = t.status_id
         LEFT JOIN sys_task_status_categories cur_cat ON cur_cat.id = cur_ts.category_id
         LEFT JOIN counts ON counts.root_id = t.id
  WHERE t.id = ANY ($1::UUID[])
`;

const toDoneGateState = (row: IDoneGateRow): IDoneGateState => ({
  taskId: row.id,
  isSubtask: row.is_subtask === true,
  isDone: row.is_done === true,
  openSubtasks: Number(row.open_subtasks) || 0,
  totalSubtasks: Number(row.total_subtasks) || 0,
  approvalState: isTaskApprovalState(row.approval_state) ? row.approval_state : TASK_APPROVAL_STATES.NONE,
  requireApproval: row.require_approval !== false,
  requireSubtasksDone: row.require_subtasks_done !== false,
});

/** Done-gate facts of tasks (settings, open subtasks, approval), for the checks and for the UI. */
export const getDoneGateStates = async (
  taskIds: Array<string | null | undefined>,
  countedAsDoneIds: Array<string | null | undefined> = []
): Promise<IDoneGateState[]> => {
  const ids = toIdList(taskIds);
  if (!ids.length) return [];
  const result = await db.query(DONE_GATE_SQL, [ids, toIdList(countedAsDoneIds)]);
  return (result.rows as IDoneGateRow[]).map(toDoneGateState);
};

/** What stops this task from moving into a done status right now (subtasks first, then approval). */
export const getDoneBlockerFromState = (
  state: IDoneGateState,
  options: { ignoreApproval?: boolean } = {}
): IDoneBlocker | null => {
  // Only a move INTO done is gated: a done task may move between done statuses.
  if (state.isDone) return null;
  const base = { taskId: state.taskId, openSubtasks: state.openSubtasks, totalSubtasks: state.totalSubtasks };
  if (state.requireSubtasksDone && state.openSubtasks > 0) {
    return { ...base, reason: DONE_BLOCKER_REASONS.SUBTASKS };
  }
  // A subtask can carry an approval, but only parent tasks are gated by it when moving to done.
  if (!options.ignoreApproval && state.requireApproval && !state.isSubtask && !isApprovedState(state.approvalState)) {
    return { ...base, reason: DONE_BLOCKER_REASONS.APPROVAL };
  }
  return null;
};

const isDoneStatus = async (statusId: string): Promise<boolean> => {
  const result = await db.query(
    `SELECT 1
     FROM task_statuses ts
            JOIN sys_task_status_categories cat ON cat.id = ts.category_id
     WHERE ts.id = $1::UUID
       AND cat.is_done IS TRUE`,
    [statusId]
  );
  return result.rows.length > 0;
};

/**
 * B + B2: the tasks of the list that may NOT move to `statusId`, with the reason. Subtasks that move
 * to done in the same request count as done. Empty when `statusId` is not a done status.
 */
export const getDoneBlockers = async (
  taskIds: Array<string | null | undefined>,
  statusId: string | null | undefined,
  options: { ignoreApproval?: boolean } = {}
): Promise<IDoneBlocker[]> => {
  const ids = toIdList(taskIds);
  if (!ids.length || !statusId) return [];
  try {
    if (!(await isDoneStatus(statusId))) return [];
    const states = await getDoneGateStates(ids, ids);
    return states
      .map(state => getDoneBlockerFromState(state, options))
      .filter((blocker): blocker is IDoneBlocker => blocker !== null);
  } catch (error) {
    log_error(error);
    // Fail closed: nothing is completed when the gate cannot be evaluated.
    return ids.map(taskId => ({ taskId, reason: DONE_BLOCKER_REASONS.APPROVAL, openSubtasks: 0, totalSubtasks: 0 }));
  }
};

/** The first blocker of a list: open subtasks are reported before a missing approval. */
export const pickDoneBlocker = (blockers: IDoneBlocker[]): IDoneBlocker | null =>
  blockers.find(blocker => blocker.reason === DONE_BLOCKER_REASONS.SUBTASKS) || blockers[0] || null;

/** B + B2 for one task. */
export const getDoneBlocker = async (
  taskId: string | null | undefined,
  statusId: string | null | undefined,
  options: { ignoreApproval?: boolean } = {}
): Promise<IDoneBlocker | null> => pickDoneBlocker(await getDoneBlockers([taskId], statusId, options));

export const doneBlockerCode = (blocker: IDoneBlocker): TaskRestrictionCode =>
  blocker.reason === DONE_BLOCKER_REASONS.SUBTASKS
    ? TASK_RESTRICTION_CODES.SUBTASKS_OPEN
    : TASK_RESTRICTION_CODES.APPROVAL_REQUIRED;

const doneBlockerParams = (blocker: IDoneBlocker): Record<string, number> => ({
  open: blocker.openSubtasks,
  total: blocker.totalSubtasks,
});

/** The translated message of a done blocker ("Finish all subtasks first (2 of 5 still open)"). */
export const getDoneBlockerMessage = (userId: string | null | undefined, blocker: IDoneBlocker): Promise<string> =>
  getRestrictionMessage(userId, doneBlockerCode(blocker), doneBlockerParams(blocker));

/**
 * B for a task that is being created directly in a status: a new task is never approved, so it cannot
 * be created in a done status while the organization requires approval. Subtasks are not gated.
 */
export const isNewTaskBlockedByApproval = async (
  projectId: string | null | undefined,
  statusId: string | null | undefined,
  parentTaskId?: string | null
): Promise<boolean> => {
  if (!projectId || !statusId || parentTaskId) return false;
  try {
    const result = await db.query(
      `SELECT 1
       FROM projects p
              JOIN teams tm_owner ON tm_owner.id = p.team_id
              LEFT JOIN organizations o ON o.user_id = tm_owner.user_id
              JOIN task_statuses ts ON ts.id = $2::UUID
              JOIN sys_task_status_categories cat ON cat.id = ts.category_id
       WHERE p.id = $1::UUID
         AND cat.is_done IS TRUE
         AND COALESCE(o.require_approval_before_done, TRUE) IS TRUE
       LIMIT 1`,
      [projectId, statusId]
    );
    return result.rows.length > 0;
  } catch (error) {
    log_error(error);
    return true;
  }
};

export interface ITaskApprovalRights {
  /** May set / clear "Team Lead approved" (and pending / rejected / none). */
  canTeamLeadApprove: boolean;
  /** May set / clear "Head approved". */
  canHeadApprove: boolean;
  approvalState: TaskApprovalState;
  isSubtask: boolean;
  projectId: string | null;
}

const NO_APPROVAL_RIGHTS: ITaskApprovalRights = {
  canTeamLeadApprove: false,
  canHeadApprove: false,
  approvalState: TASK_APPROVAL_STATES.NONE,
  isSubtask: false,
  projectId: null,
};

/**
 * Approval rights, for many tasks of ONE project. `$1` user, `$2` task ids.
 *
 * The reporting chain is the same hierarchy as the deadline notifications (assignee -> Team Lead ->
 * Head, team_members.reports_to_member_id), followed upwards with the usual depth limit:
 *   - Team Lead approval: anyone above an assignee in the chain (the direct lead, or any lead/Head
 *     above), and the assignee of the task's phase when they hold the Team Lead role;
 *   - Head approval: the lead above the Team Lead (level 2 and higher), or the direct lead when
 *     nobody is above them and their job title contains "Head";
 *   - every Team Lead (workspace role) and Head (someone an active member reports to): the Team Lead
 *     approval on ANY task, whether or not it is assigned to them or to someone of their team;
 *   - Project Managers, Admins and Owners: both.
 * Other people in the chain do not approve a task they are assigned to. Guests never approve.
 */
const APPROVAL_RIGHTS_SQL = `
  WITH RECURSIVE task_rows AS (
    SELECT t.id, t.project_id, t.parent_task_id, t.approval_state, p.team_id
    FROM tasks t
           JOIN projects p ON p.id = t.project_id
    WHERE t.id = ANY ($2::UUID[])
  ),
  me AS (
    SELECT tm.id,
           tm.team_id,
           tm.reports_to_member_id,
           COALESCE(tm.is_guest, FALSE) AS is_guest,
           (${IS_ADMIN_OR_OWNER_ROLE_SQL} OR EXISTS (SELECT 1 FROM teams tw WHERE tw.id = tm.team_id AND tw.user_id = $1)) AS is_admin_or_owner,
           (LOWER(TRIM(r.name)) IN ('team lead', 'teamlead')) AS is_team_lead,
           EXISTS (
             SELECT 1 FROM team_members rep
             WHERE rep.reports_to_member_id = tm.id
               AND rep.team_id = tm.team_id
               AND rep.active IS TRUE
           ) AS has_reports,
           COALESCE((SELECT jt.name FROM job_titles jt WHERE jt.id = tm.job_title_id), '') ~* 'head' AS has_head_title
    FROM team_members tm
           JOIN roles r ON r.id = tm.role_id
    WHERE tm.user_id = $1
      AND tm.active IS TRUE
      AND tm.team_id IN (SELECT team_id FROM task_rows)
  ),
  chain (task_id, member_id, level) AS (
    SELECT ta.task_id, a.reports_to_member_id, 1
    FROM tasks_assignees ta
           JOIN team_members a ON a.id = ta.team_member_id
    WHERE ta.task_id IN (SELECT id FROM task_rows)
      AND a.reports_to_member_id IS NOT NULL
    UNION
    SELECT c.task_id, l.reports_to_member_id, c.level + 1
    FROM chain c
           JOIN team_members l ON l.id = c.member_id
    WHERE l.reports_to_member_id IS NOT NULL
      AND c.level < ${MAX_HIERARCHY_DEPTH}
  )
  SELECT tr.id,
         tr.project_id,
         tr.approval_state,
         (tr.parent_task_id IS NOT NULL) AS is_subtask,
         me.id AS team_member_id,
         COALESCE(me.is_guest, FALSE) AS is_guest,
         COALESCE(me.is_admin_or_owner, FALSE) AS is_admin_or_owner,
         EXISTS (
           SELECT 1
           FROM project_members pm
                  JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
           WHERE pm.project_id = tr.project_id
             AND pm.team_member_id = me.id
             AND pal.key IN ('PROJECT_MANAGER', 'ADMIN')
         ) AS is_project_manager,
         EXISTS (
           SELECT 1 FROM tasks_assignees ta WHERE ta.task_id = tr.id AND ta.team_member_id = me.id
         ) AS is_assignee,
         (SELECT MIN(c.level) FROM chain c WHERE c.task_id = tr.id AND c.member_id = me.id) AS min_level,
         (SELECT MAX(c.level) FROM chain c WHERE c.task_id = tr.id AND c.member_id = me.id) AS max_level,
         (me.reports_to_member_id IS NULL) AS is_top_of_chain,
         COALESCE(me.has_head_title, FALSE) AS has_head_title,
         COALESCE(me.is_team_lead, FALSE) AS is_team_lead,
         COALESCE(me.has_reports, FALSE) AS has_reports,
         (
           COALESCE(me.is_team_lead, FALSE)
           AND EXISTS (
             SELECT 1
             FROM task_phase tp
                    JOIN project_phase_assignees ppa ON ppa.phase_id = tp.phase_id
             WHERE tp.task_id = tr.id
               AND ppa.team_member_id = me.id
           )
         ) AS is_phase_team_lead
  FROM task_rows tr
         LEFT JOIN me ON me.team_id = tr.team_id
`;

interface IApprovalRightsRow {
  id: string;
  project_id: string;
  approval_state: string;
  is_subtask: boolean;
  team_member_id: string | null;
  is_guest: boolean;
  is_admin_or_owner: boolean;
  is_project_manager: boolean;
  is_assignee: boolean;
  min_level: number | null;
  max_level: number | null;
  is_top_of_chain: boolean;
  has_head_title: boolean;
  is_team_lead?: boolean;
  has_reports?: boolean;
  is_phase_team_lead: boolean;
}

const toApprovalRights = (row: IApprovalRightsRow): ITaskApprovalRights => {
  const base = {
    approvalState: isTaskApprovalState(row.approval_state) ? row.approval_state : TASK_APPROVAL_STATES.NONE,
    isSubtask: row.is_subtask === true,
    projectId: row.project_id,
  };
  if (!row.team_member_id) return { ...base, canTeamLeadApprove: false, canHeadApprove: false };

  const isManager =
    row.is_admin_or_owner === true || (row.is_guest !== true && row.is_project_manager === true);
  if (isManager) return { ...base, canTeamLeadApprove: true, canHeadApprove: true };
  // A guest never approves.
  if (row.is_guest === true) return { ...base, canTeamLeadApprove: false, canHeadApprove: false };

  // A Team Lead or Head approves any task (assigned to them or not, in their chain or not); only the
  // Head approval stays tied to the reporting chain below.
  const isLeadOrHead = row.is_team_lead === true || row.has_reports === true;
  // Anyone else does not approve a task they are assigned to.
  if (row.is_assignee === true && !isLeadOrHead) {
    return { ...base, canTeamLeadApprove: false, canHeadApprove: false };
  }

  const minLevel = row.min_level === null ? null : Number(row.min_level);
  const maxLevel = row.max_level === null ? null : Number(row.max_level);
  const inChain = minLevel !== null;
  const canHeadApprove =
    inChain &&
    row.is_assignee !== true &&
    ((maxLevel !== null && maxLevel >= 2) ||
      (row.is_top_of_chain === true && row.has_head_title === true));
  return {
    ...base,
    canTeamLeadApprove: isLeadOrHead || inChain || row.is_phase_team_lead === true,
    canHeadApprove,
  };
};

/** Approval rights of a user on several tasks (task id -> rights). Unknown tasks are left out. */
export const getTaskApprovalRightsForTasks = async (
  userId: string | null | undefined,
  taskIds: Array<string | null | undefined>
): Promise<Map<string, ITaskApprovalRights>> => {
  const rights = new Map<string, ITaskApprovalRights>();
  const ids = toIdList(taskIds);
  if (!userId || !ids.length) return rights;
  try {
    const result = await db.query(APPROVAL_RIGHTS_SQL, [userId, ids]);
    for (const row of result.rows as IApprovalRightsRow[]) {
      if (!rights.has(row.id)) rights.set(row.id, toApprovalRights(row));
    }
  } catch (error) {
    log_error(error);
  }
  return rights;
};

/** Approval rights of a user on one task. */
export const getTaskApprovalRights = async (
  userId: string | null | undefined,
  taskId: string | null | undefined
): Promise<ITaskApprovalRights> => {
  if (!taskId) return NO_APPROVAL_RIGHTS;
  return (await getTaskApprovalRightsForTasks(userId, [taskId])).get(taskId) || NO_APPROVAL_RIGHTS;
};

/**
 * Whether these rights allow moving the approval from its current state to `next`.
 * Head approval (granting it, or taking it away) needs Head rights; everything else needs Team Lead
 * rights. Head rights always include Team Lead rights.
 */
export const canChangeApprovalTo = (rights: ITaskApprovalRights, next: TaskApprovalState): boolean => {
  if (next === rights.approvalState) return rights.canTeamLeadApprove || rights.canHeadApprove;
  const touchesHead =
    next === TASK_APPROVAL_STATES.HEAD_APPROVED || rights.approvalState === TASK_APPROVAL_STATES.HEAD_APPROVED;
  return touchesHead ? rights.canHeadApprove : rights.canTeamLeadApprove || rights.canHeadApprove;
};

/**
 * D: the members of the list this user may NOT assign a task to. Empty when the user is not limited
 * (setting off, Owner / Admin, or neither Team Lead nor Head) or when everyone is on their own team.
 * Fails closed: when the team cannot be read, nobody but the user themselves is assignable.
 */
export const getAssigneesOutsideOwnTeam = async (
  policy: ITaskPolicy,
  memberIds: Array<string | null | undefined>
): Promise<string[]> => {
  if (!policy.isAssignmentLimitedToOwnTeam) return [];
  const ids = toIdList(memberIds).filter(id => id !== policy.teamMemberId);
  if (!ids.length) return [];
  if (!policy.teamMemberId || !policy.teamId) return ids;
  try {
    const ownTeam = new Set(await getMyTeamMemberIds(policy.teamMemberId, policy.teamId));
    return ids.filter(id => !ownTeam.has(id));
  } catch (error) {
    log_error(error);
    return ids;
  }
};

/** D, resolved from a project (task creation). */
export const getAssigneesOutsideOwnTeamInProject = async (
  userId: string | null | undefined,
  projectId: string | null | undefined,
  memberIds: Array<string | null | undefined>
): Promise<string[]> => {
  if (!toIdList(memberIds).length) return [];
  return getAssigneesOutsideOwnTeam(await getProjectTaskPolicy(userId, projectId), memberIds);
};

/** D, resolved from a task. */
export const getAssigneesOutsideOwnTeamForTask = async (
  userId: string | null | undefined,
  taskId: string | null | undefined,
  memberIds: Array<string | null | undefined>
): Promise<string[]> => {
  if (!toIdList(memberIds).length) return [];
  return getAssigneesOutsideOwnTeam(await getTaskPolicy(userId, taskId), memberIds);
};

/** D for bulk actions: the members the user may not assign in the project of ANY of the tasks. */
export const getAssigneesOutsideOwnTeamForTasks = async (
  userId: string | null | undefined,
  taskIds: Array<string | null | undefined>,
  memberIds: Array<string | null | undefined>
): Promise<string[]> => {
  const members = toIdList(memberIds);
  const ids = toIdList(taskIds);
  if (!members.length || !ids.length) return [];
  if (!userId) return members;
  try {
    const result = await db.query(
      `SELECT ${POLICY_COLUMNS_SQL}
       FROM (SELECT DISTINCT project_id FROM tasks WHERE id = ANY ($2::UUID[])) tp
              JOIN projects p ON p.id = tp.project_id
       ${POLICY_JOINS_SQL}`,
      [userId, ids]
    );
    if (!result.rows.length) return members;
    const outside = new Set<string>();
    for (const row of result.rows as IPolicyRow[]) {
      for (const id of await getAssigneesOutsideOwnTeam(toPolicy(row), members)) outside.add(id);
    }
    return [...outside];
  } catch (error) {
    log_error(error);
    return members;
  }
};

/** Team member ids of an `assignees` payload (ids, or objects carrying `team_member_id` / `id`). */
export const toAssigneeIds = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return toIdList(
    list.map(item => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const ref = item as { team_member_id?: unknown; id?: unknown };
        const id = ref.team_member_id ?? ref.id;
        return typeof id === "string" ? id : null;
      }
      return null;
    })
  );
};

/** HTTP rejection: 403 with a code the frontend understands and a translated message. */
export const sendRestrictionResponse = async (
  res: IWorkLenzResponse,
  userId: string | null | undefined,
  code: TaskRestrictionCode,
  extra: Record<string, unknown> = {},
  params: Record<string, string | number> = {}
): Promise<IWorkLenzResponse> =>
  res.status(403).send(new ServerResponse(false, { code, ...extra }, await getRestrictionMessage(userId, code, params)));

export interface ITaskChangeRejectedPayload {
  code: TaskRestrictionCode;
  message: string;
  task_id: string | null;
  field: RestrictedTaskField | "status" | "approval" | null;
  open_subtasks?: number;
  total_subtasks?: number;
}

/** Socket rejection of a completion (open subtasks, or no approval). */
export const emitDoneBlocked = (
  socket: Socket,
  userId: string | null | undefined,
  blocker: IDoneBlocker
): Promise<void> => emitTaskChangeRejected(socket, userId, doneBlockerCode(blocker), blocker.taskId, "status", blocker);

/** Socket rejection: one event for every refused change, so the client can explain and resync. */
export const emitTaskChangeRejected = async (
  socket: Socket,
  userId: string | null | undefined,
  code: TaskRestrictionCode,
  taskId: string | null | undefined,
  field: ITaskChangeRejectedPayload["field"],
  blocker?: IDoneBlocker | null
): Promise<void> => {
  const payload: ITaskChangeRejectedPayload = {
    code,
    message: await getRestrictionMessage(userId, code, blocker ? doneBlockerParams(blocker) : {}),
    task_id: taskId || null,
    field,
    ...(blocker ? { open_subtasks: blocker.openSubtasks, total_subtasks: blocker.totalSubtasks } : {}),
  };
  socket.emit(SocketEvents.TASK_CHANGE_REJECTED.toString(), payload);
};

/**
 * Socket guard for A. Returns TRUE (and tells the client) when the change must be refused.
 * Usage: `if (await rejectRestrictedFieldChangeSocket(socket, userId, taskId, RESTRICTED_TASK_FIELDS.DATES)) return;`
 */
export const rejectRestrictedFieldChangeSocket = async (
  socket: Socket,
  userId: string | null | undefined,
  taskId: string | null | undefined,
  field: RestrictedTaskField
): Promise<boolean> => {
  if (!(await isMemberFieldEditRestrictedForTask(userId, taskId))) return false;
  await emitTaskChangeRejected(socket, userId, TASK_RESTRICTION_CODES.FIELD_RESTRICTED, taskId, field);
  return true;
};

/**
 * HTTP guard for A on a list of tasks. Returns the 403 response when refused, otherwise null.
 * Usage: `const denied = await rejectRestrictedFieldChange(res, userId, ids, field); if (denied) return denied;`
 */
export const rejectRestrictedFieldChange = async (
  res: IWorkLenzResponse,
  userId: string | null | undefined,
  taskIds: Array<string | null | undefined>,
  field: RestrictedTaskField
): Promise<IWorkLenzResponse | null> => {
  if (!(await isMemberFieldEditRestrictedForTasks(userId, taskIds))) return null;
  return sendRestrictionResponse(res, userId, TASK_RESTRICTION_CODES.FIELD_RESTRICTED, { field });
};

/** HTTP guard for A on a project (task creation). */
export const rejectRestrictedFieldChangeInProject = async (
  res: IWorkLenzResponse,
  userId: string | null | undefined,
  projectId: string | null | undefined,
  field: RestrictedTaskField
): Promise<IWorkLenzResponse | null> => {
  if (!(await isMemberFieldEditRestricted(userId, projectId))) return null;
  return sendRestrictionResponse(res, userId, TASK_RESTRICTION_CODES.FIELD_RESTRICTED, { field });
};

/**
 * Socket guard for D. Returns TRUE (and tells the client) when one of the new assignees is not on the
 * user's own team.
 */
export const rejectAssigneesOutsideOwnTeamSocket = async (
  socket: Socket,
  userId: string | null | undefined,
  taskId: string | null | undefined,
  memberIds: Array<string | null | undefined>
): Promise<boolean> => {
  const outside = await getAssigneesOutsideOwnTeamForTask(userId, taskId, memberIds);
  if (!outside.length) return false;
  await emitTaskChangeRejected(
    socket,
    userId,
    TASK_RESTRICTION_CODES.ASSIGNEE_OUTSIDE_TEAM,
    taskId,
    RESTRICTED_TASK_FIELDS.ASSIGNEES
  );
  return true;
};

/** HTTP rejection for D. */
export const sendAssigneeOutsideTeamResponse = (
  res: IWorkLenzResponse,
  userId: string | null | undefined,
  outside: string[]
): Promise<IWorkLenzResponse> =>
  sendRestrictionResponse(res, userId, TASK_RESTRICTION_CODES.ASSIGNEE_OUTSIDE_TEAM, {
    field: RESTRICTED_TASK_FIELDS.ASSIGNEES,
    team_member_ids: outside,
  });

/** HTTP guard for B + B2. Returns the 403 response when any task is blocked, otherwise null. */
export const rejectBlockedCompletion = async (
  res: IWorkLenzResponse,
  userId: string | null | undefined,
  taskIds: Array<string | null | undefined>,
  statusId: string | null | undefined
): Promise<IWorkLenzResponse | null> => {
  const blockers = await getDoneBlockers(taskIds, statusId);
  const blocker = pickDoneBlocker(blockers);
  if (!blocker) return null;
  return sendRestrictionResponse(
    res,
    userId,
    doneBlockerCode(blocker),
    {
      task_ids: blockers.map(item => item.taskId),
      open_subtasks: blocker.openSubtasks,
      total_subtasks: blocker.totalSubtasks,
    },
    doneBlockerParams(blocker)
  );
};

export interface ITaskFieldPermissionFlags {
  /** Setting A is on. */
  members_cannot_edit_task_fields: boolean;
  /** Setting B is on. */
  require_approval_before_done: boolean;
  /** Setting B2 is on. */
  parent_done_requires_subtasks_done: boolean;
  /** This user may change dates, assignees, labels, phase and priority in the project. */
  can_edit_restricted_fields: boolean;
  /** Owner / Admin / Project Manager: may approve any task of the project. */
  can_approve_all_tasks: boolean;
  /** Team Lead / Head / manager: may hold approval rights on some tasks (resolved per task). */
  may_approve_tasks: boolean;
  /** Setting D is on. */
  leads_assign_own_team_only: boolean;
  /**
   * D applies to this user: the only members they may assign a task to (themselves and their own
   * team). NULL when they are not limited.
   */
  assignable_team_member_ids: string[] | null;
}

/** D: the members a limited Team Lead / Head may assign (themselves first), or NULL when not limited. */
const getAssignableTeamMemberIds = async (policy: ITaskPolicy): Promise<string[] | null> => {
  if (!policy.isAssignmentLimitedToOwnTeam) return null;
  if (!policy.teamMemberId || !policy.teamId) return [];
  try {
    return [policy.teamMemberId, ...(await getMyTeamMemberIds(policy.teamMemberId, policy.teamId))];
  } catch (error) {
    log_error(error);
    return [policy.teamMemberId];
  }
};

/** Flags sent with the project so the frontend can make the controls read-only. */
export const getTaskFieldPermissionFlags = async (
  userId: string | null | undefined,
  projectId: string | null | undefined
): Promise<ITaskFieldPermissionFlags> => {
  const policy = await getProjectTaskPolicy(userId, projectId);
  return {
    members_cannot_edit_task_fields: policy.membersCannotEditFields,
    require_approval_before_done: policy.requireApprovalBeforeDone,
    parent_done_requires_subtasks_done: policy.parentDoneRequiresSubtasksDone,
    can_edit_restricted_fields: !policy.isFieldRestricted,
    can_approve_all_tasks: policy.isManager,
    may_approve_tasks: policy.isLeadOrManager,
    leads_assign_own_team_only: policy.leadsAssignOwnTeamOnly,
    assignable_team_member_ids: await getAssignableTeamMemberIds(policy),
  };
};
