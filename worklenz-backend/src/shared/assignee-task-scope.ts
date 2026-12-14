import type { PoolClient } from "pg";
import { Server, Socket } from "socket.io";
import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { hasTeamAdminPrivileges } from "./team-permissions";
import { teamMemberIsGuestPredicate } from "./guest-access-sql";
import {
  buildIsPhaseOnlyAssigneeSql,
  buildProjectHasPhaseOnlyAssigneesSql,
  buildScopedPhaseIdsSql,
  buildTaskInAssignedPhasesSql,
  buildTaskInPhasesClause,
  buildUserIsPhaseOnlyAssigneeSql,
} from "./phase-only-access";
import {
  ACCESS_OVERRIDE_LEVELS,
  AccessOverrideLevel,
  buildEffectiveOverrideLevelSql,
  buildIsProjectAssigneeSql,
  buildMemberVisibleTasksSql,
  buildProjectHasLimitingOverridesSql,
  buildTaskGrantedSql,
  buildTaskIsParentOfGrantedSql,
  buildUserEffectiveOverrideLevelSql,
  toAccessOverrideLevel,
} from "./project-access-overrides";

export { buildMemberVisibleTasksSql } from "./project-access-overrides";

/**
 * Assignee-scope enforcement for `projects.restrict_tasks_to_assignee`.
 *
 * When the setting is ON the scope depends on how the person is assigned:
 * 1. Assigned to the PROJECT itself (a project member that was not added only by a task assignment,
 *    see project_members.added_via_task_assignment; no phase-only / 'tasks' access): sees the WHOLE
 *    project (all tasks, subtasks and phases), Team Leads / Heads included.
 * 2. Assigned to a PHASE only (phase-only access, not a project member): every task (and subtask) of
 *    those phases.
 * 3. Assigned only to a TASK / subtask (added to the project by that assignment): just that task. A
 *    subtask in scope whose parent is not is listed on its own (with the parent's name for context);
 *    the parent is not shown just for context. They also see every task of the phases they are an
 *    assignee of when the project has phase assignees turned on.
 *
 * TVR-17 / TVR-1 role mapping (always bypass, regardless of setting):
 * - Owner (workspace / team owner)
 * - Admin (workspace role)
 * - Guest (team_members.is_guest or project access level GUEST)
 * - Project Manager (per-project access level PROJECT_MANAGER)
 * A Team Lead is exempt only as a project assignee (rule 1); added only through a task they get rule 3.
 *
 * TVR-18 / TVR-1 surface scope (this pass):
 * IN SCOPE — List, Board, Roadmap/Gantt, Calendar, in-project search/quick-find,
 *            task deep-link / socket task payloads (with notification/mention exception).
 * EXPLICITLY OUT OF SCOPE — workspace Reports, Team Lead Reports, project Workload,
 *            project Insights/Overview dashboards, and other reporting aggregates.
 *            Do not wire `resolveAssigneeTaskScope` / multi-project clauses into those
 *            controllers without a new product decision. Task-detail access checks
 *            (TVR-11) still apply if a restricted member opens a specific task from
 *            an excluded surface.
 *
 * Phase-only access (see phase-only-access.ts): a person who is not a project member but is
 * assigned to phases of the project only sees the tasks (and subtasks) of those phases, on the
 * same surfaces, whatever `restrict_tasks_to_assignee` says. A Team Lead is exempt from the
 * assignee scope only where they are assigned to the project, so the Team Lead session shortcut is
 * not used for that check: it is resolved from the database on every request.
 *
 * Access overrides (project-access-overrides.ts), set by an Owner/Admin per person and project, come
 * first for everyone but Owners/Admins: 'none' hides the project, 'whole_project' shows every task
 * (whatever `restrict_tasks_to_assignee` says, Team Leads included), 'phases' scopes by phase (as
 * phase-only access, member or not) and 'tasks' scopes to their assigned tasks plus the granted tasks
 * (whatever the project setting says, Team Leads, guests and Project Managers included). Guests are
 * therefore resolved from the database too (a guest may be limited), only Owners/Admins are exempt
 * from the session alone.
 */

/** Documented surfaces that intentionally do NOT apply assignee-scope filtering (TVR-18). */
export const ASSIGNEE_SCOPE_EXCLUDED_SURFACES = [
  "reports",
  "team-lead-reports",
  "workload",
  "project-insights",
  "project-overview-dashboard",
] as const;

export type AssigneeScopeExcludedSurface =
  (typeof ASSIGNEE_SCOPE_EXCLUDED_SURFACES)[number];

export interface AssigneeTaskScope {
  /** When true, SQL must filter to the requester's visible tasks */
  applyFilter: boolean;
  teamMemberId: string | null;
  /**
   * Phase-only access: the requester is not a project member and only sees the tasks of these
   * phases. When set (with applyFilter), the filter is by phase, not by assignee.
   */
  phaseIds?: string[];
  /**
   * `restrict_tasks_to_assignee` scope of someone assigned only to tasks: all tasks of the phases
   * `teamMemberId` is an assignee of (phase assignees enabled) count too. Not set for a 'tasks'
   * access override, which stays limited to their own and the granted tasks.
   */
  includeAssignedPhases?: boolean;
}

export interface AssigneeScopeSqlFragment {
  clause: string;
  params: Array<string | string[]>;
}

/**
 * Fast session-only exemption (Owner / Admin / Guest). A Team Lead is not exempt here: the database
 * decides whether they are assigned to the project.
 * Project Manager still requires a DB check (per-project).
 * Single-project checks use isSessionExemptForProject first instead: a Team Lead who is
 * not a project member may have phase-only access there.
 */
export const isAssigneeScopeSessionExempt = (
  session?: IPassportSession | null
): boolean => {
  if (!session) return false;
  if (hasTeamAdminPrivileges(session)) return true;
  if (session.is_guest === true) return true;
  return false;
};

/**
 * Session-only exemption that is safe for single-project checks: Owner / Admin, who always see
 * everything (access overrides never limit them). Guests and Team Leads are resolved from the
 * database: an access override may limit them on a project.
 */
const isSessionExemptForProject = (session?: IPassportSession | null): boolean => {
  if (!session) return false;
  return hasTeamAdminPrivileges(session);
};

/**
 * SQL boolean expression: requester is Owner / Admin / Team Lead for the
 * project's team. Expects aliases `p` (projects), joinable via `p.team_id`,
 * and `userIdExpression` (e.g. `$1` or `$1::UUID`).
 */
export const buildPrivilegedWorkspaceRoleExemptSql = (
  userIdExpression: string
): string => `(
  EXISTS (
    SELECT 1 FROM teams t_owner
    WHERE t_owner.id = p.team_id
      AND t_owner.user_id = ${userIdExpression}
  )
  OR EXISTS (
    SELECT 1
    FROM team_members tm_priv
    JOIN roles r_priv ON r_priv.id = tm_priv.role_id
    WHERE tm_priv.user_id = ${userIdExpression}
      AND tm_priv.team_id = p.team_id
      AND COALESCE(r_priv.name, '') IN ('Owner', 'Admin', 'Team Lead')
  )
)`;

/**
 * SQL boolean: requester is Owner / Admin for the project's team (the roles the assignee scope never
 * limits; a Team Lead is exempt only as a project assignee). Same aliases as buildPrivilegedWorkspaceRoleExemptSql.
 */
export const buildAdminRoleExemptSql = (userIdExpression: string): string => `(
  EXISTS (
    SELECT 1 FROM teams t_owner
    WHERE t_owner.id = p.team_id
      AND t_owner.user_id = ${userIdExpression}
  )
  OR EXISTS (
    SELECT 1
    FROM team_members tm_priv
    JOIN roles r_priv ON r_priv.id = tm_priv.role_id
    WHERE tm_priv.user_id = ${userIdExpression}
      AND tm_priv.team_id = p.team_id
      AND COALESCE(r_priv.name, '') IN ('Owner', 'Admin')
  )
)`;

/**
 * SQL boolean: requester is a Guest on this project (team guest flag or
 * project access level GUEST). Expects `p` projects alias and optional
 * `tm` team_members row for the same user/team when available.
 */
export const buildGuestExemptSql = (
  userIdExpression: string,
  teamMemberAlias?: string
): string => {
  const guestFlag = teamMemberAlias
    ? teamMemberIsGuestPredicate(teamMemberAlias)
    : `EXISTS (
        SELECT 1 FROM team_members tm_g
        WHERE tm_g.user_id = ${userIdExpression}
          AND tm_g.team_id = p.team_id
          AND tm_g.is_guest = TRUE
      )`;

  return `(
    ${guestFlag}
    OR EXISTS (
      SELECT 1
      FROM project_members pm_g
      JOIN project_access_levels pal_g ON pal_g.id = pm_g.project_access_level_id
      JOIN team_members tm_g2 ON tm_g2.id = pm_g.team_member_id
      WHERE pm_g.project_id = p.id
        AND tm_g2.user_id = ${userIdExpression}
        AND pal_g.key = 'GUEST'
    )
  )`;
};

/**
 * SQL predicate: task is assigned to the member (with `includeAssignedPhases`, or in a phase they are an
 * assignee of), or granted to them by a 'tasks' access override.
 * `taskIdExpression` examples: `t.id`, `id`, `subtask.id`
 * `teamMemberIdParamIndex` is the $N position bound to the member's team_member_id.
 *
 * TVR-14: `tasks_assignees` is many-to-many — if the member is any one of several
 * assignees on a task, the first IN-clause matches and the task is visible.
 */
export const buildAssigneeVisibleTasksClause = (
  taskIdExpression: string,
  teamMemberIdParamIndex: number,
  includeAssignedPhases = false
): string => buildMemberVisibleTasksSql(taskIdExpression, `$${teamMemberIdParamIndex}::UUID`, includeAssignedPhases);


/**
 * The visibility predicate for an active scope whose single param sits at `paramIndex`:
 * by phase for phase-only access, by assignee otherwise.
 */
export const buildScopeVisibleTasksClause = (
  scope: AssigneeTaskScope,
  taskIdExpression: string,
  paramIndex: number
): string =>
  scope.phaseIds
    ? buildTaskInPhasesClause(taskIdExpression, `$${paramIndex}`)
    : buildAssigneeVisibleTasksClause(taskIdExpression, paramIndex, scope.includeAssignedPhases === true);

/**
 * TVR-13: true when the member sees the task only as the parent of a subtask granted to them by a
 * 'tasks' access override (not assigned or granted itself). Used as a SELECT expression when the
 * assignee-scope filter applies. (The parent of an assigned subtask is no longer shown at all.)
 */
export const buildAssigneeScopeReadonlyExpression = (
  taskIdExpression: string,
  teamMemberIdParamIndex: number
): string => {
  const p = `$${teamMemberIdParamIndex}::UUID`;
  // A task granted by a 'tasks' access override (or a subtask of one) is theirs to work on.
  return `(
    NOT EXISTS (
      SELECT 1 FROM tasks_assignees
      WHERE task_id = ${taskIdExpression}
        AND team_member_id = ${p}
    )
    AND NOT ${buildTaskGrantedSql(taskIdExpression, p)}
    AND ${buildTaskIsParentOfGrantedSql(taskIdExpression, p)}
  )`;
};

/**
 * Builds a WHERE fragment for a single-project query.
 * Returns empty clause when the requester is not restricted.
 */
export const buildAssigneeScopeFilter = (
  scope: AssigneeTaskScope,
  taskIdExpression: string,
  paramOffset: number
): AssigneeScopeSqlFragment => {
  if (!scope.applyFilter) {
    return { clause: "", params: [] };
  }

  if (scope.phaseIds) {
    if (scope.phaseIds.length === 0) return { clause: "1 = 0", params: [] };
    return {
      clause: buildTaskInPhasesClause(taskIdExpression, `$${paramOffset}`),
      params: [scope.phaseIds],
    };
  }

  if (!scope.teamMemberId) {
    return { clause: "1 = 0", params: [] };
  }

  return {
    clause: buildAssigneeVisibleTasksClause(taskIdExpression, paramOffset, scope.includeAssignedPhases === true),
    params: [scope.teamMemberId],
  };
};

/**
 * TVR-15: progress / complete_ratio from assignee-visible subtasks only.
 * When the task itself is done → 100. When it has visible children → ratio among
 * those. Otherwise fall back to stored progress_value (leaf / no visible kids).
 */
export const buildAssigneeScopedProgressExpression = (
  taskIdExpression: string,
  teamMemberIdParamIndex: number,
  includeAssignedPhases = false
): string => {
  const visibleChild = buildAssigneeVisibleTasksClause(
    "st.id",
    teamMemberIdParamIndex,
    includeAssignedPhases
  );
  return `(CASE
    WHEN EXISTS(
      SELECT 1
      FROM tasks_with_status_view
      WHERE tasks_with_status_view.task_id = ${taskIdExpression}
        AND is_done IS TRUE
    ) THEN 100
    WHEN EXISTS (
      SELECT 1
      FROM tasks st
      WHERE st.parent_task_id = ${taskIdExpression}
        AND st.archived IS FALSE
        AND ${visibleChild}
    ) THEN COALESCE(
      (
        SELECT ROUND(
          100.0 * COUNT(*) FILTER (
            WHERE EXISTS (
              SELECT 1
              FROM tasks_with_status_view tw
              WHERE tw.task_id = st.id
                AND tw.is_done IS TRUE
            )
          ) / NULLIF(COUNT(*), 0)
        )::INT
        FROM tasks st
        WHERE st.parent_task_id = ${taskIdExpression}
          AND st.archived IS FALSE
          AND ${visibleChild}
      ),
      0
    )
    ELSE COALESCE(
      (SELECT progress_value FROM tasks WHERE id = ${taskIdExpression}),
      0
    )
  END)`;
};

/**
 * Multi-project filter (home calendar, team quick-search).
 * Assumes `p` is the projects alias and `$userIdParam` is the requester's user id.
 * Session Owner/Admin/Guest callers skip the `restrict_tasks_to_assignee` part
 * (isSessionPrivileged=true); SQL still includes DB-level Owner/Admin/Guest/PM exemptions
 * as a safety net. Access overrides apply to everyone but Owners/Admins (isSessionAdmin=true skips
 * the whole clause): 'none' hides the project's tasks, 'whole_project' shows them all, 'phases' and
 * 'tasks' scope them.
 */
export const buildMultiProjectAssigneeScopeClause = (
  taskIdExpression: string,
  userIdParamIndex: number,
  isSessionPrivileged: boolean,
  isSessionAdmin = false
): string => {
  if (isSessionAdmin) return "";

  const u = `$${userIdParamIndex}::UUID`;
  const memberOfProjectTeam = `SELECT tm_mo.id FROM team_members tm_mo WHERE tm_mo.user_id = ${u} AND tm_mo.team_id = p.team_id`;
  const override = buildUserEffectiveOverrideLevelSql("p.id", u);
  // Phase-scoped access ('phases' override, or phase-only access without an override) and 'tasks'
  // overrides decide here; NULL falls through to the assignee rules below.
  const overrideClause = `CASE
      WHEN ${override} = '${ACCESS_OVERRIDE_LEVELS.NONE}' THEN FALSE
      WHEN ${override} = '${ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT}' THEN TRUE
      WHEN ${buildUserIsPhaseOnlyAssigneeSql("p.id", u, "p.team_id")} THEN EXISTS (
        SELECT 1 FROM (${memberOfProjectTeam}) mo
        WHERE ${buildTaskInAssignedPhasesSql(taskIdExpression, "p.id", "mo.id")}
      )
      WHEN ${override} = '${ACCESS_OVERRIDE_LEVELS.TASKS}' THEN EXISTS (
        SELECT 1 FROM (${memberOfProjectTeam}) mo
        WHERE ${buildMemberVisibleTasksSql(taskIdExpression, "mo.id")}
      )
      ELSE NULL
    END`;
  if (isSessionPrivileged) return `AND COALESCE(${overrideClause}, TRUE)`;

  return `AND COALESCE(${overrideClause}, (
    COALESCE(p.restrict_tasks_to_assignee, FALSE) = FALSE
    OR ${buildAdminRoleExemptSql(u)}
    OR ${buildGuestExemptSql(u)}
    OR EXISTS (
      SELECT 1
      FROM project_members pm
      JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
      JOIN team_members tm ON tm.id = pm.team_member_id
      WHERE pm.project_id = p.id
        AND tm.user_id = ${u}
        AND pal.key = 'PROJECT_MANAGER'
    )
    OR EXISTS (
      SELECT 1 FROM (${memberOfProjectTeam}) mo_pj
      WHERE ${buildIsProjectAssigneeSql("p.id", "mo_pj.id")}
    )
    OR EXISTS (
      SELECT 1 FROM (${memberOfProjectTeam}) mo_scope
      WHERE ${buildMemberVisibleTasksSql(taskIdExpression, "mo_scope.id", true)}
    )
  ))`;
};

export interface IAssigneeScopeRow {
  restrict_on: boolean;
  team_member_id: string | null;
  is_privileged_role: boolean;
  is_guest: boolean;
  is_project_manager: boolean;
  /** Assigned to the project itself (a project member not added only by a task assignment). */
  is_project_assignee?: boolean;
  is_phase_only: boolean;
  assigned_phase_ids: string[] | null;
  /** Effective access override level (project-access-overrides.ts), null = automatic. */
  override_level?: string | null;
}

/**
 * The columns resolveAssigneeTaskScope reads for one requester on one project. Expects the aliases
 * `p` (projects) and `tm` (the requester's team_members row in the project's team, LEFT JOINed) with
 * its role as `roleAlias`; `userIdExpression` is the requester's user id. Shared with bulk readers.
 */
export const buildAssigneeScopeColumnsSql = (userIdExpression: string, roleAlias: string): string => `
        COALESCE(p.restrict_tasks_to_assignee, FALSE) AS restrict_on,
        tm.id AS team_member_id,
        ${buildAdminRoleExemptSql(userIdExpression)} AS is_privileged_role,
        ${buildGuestExemptSql(userIdExpression, "tm")} AS is_guest,
        EXISTS (
          SELECT 1
          FROM project_members pm
          JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
          WHERE pm.project_id = p.id
            AND pm.team_member_id = tm.id
            AND pal.key = 'PROJECT_MANAGER'
        ) AS is_project_manager,
        (tm.id IS NOT NULL AND ${buildIsProjectAssigneeSql("p.id", "tm.id")}) AS is_project_assignee,
        ${buildIsPhaseOnlyAssigneeSql("p.id", "tm", roleAlias)} AS is_phase_only,
        CASE WHEN tm.id IS NULL THEN ARRAY[]::UUID[]
             ELSE ARRAY(${buildScopedPhaseIdsSql("p.id", "tm.id")}) END AS assigned_phase_ids,
        ${buildEffectiveOverrideLevelSql("p.id", "tm", roleAlias)} AS override_level`;

/**
 * The assignee scope from the requester's session and the row of buildAssigneeScopeColumnsSql
 * (pure; same rules as resolveAssigneeTaskScope).
 */
export const assigneeScopeFromRow = (
  row: IAssigneeScopeRow | undefined,
  session?: IPassportSession | null
): AssigneeTaskScope => {
  // TVR-17: Owner / Admin bypass from session immediately (never limited by an access override).
  if (isSessionExemptForProject(session)) {
    return { applyFilter: false, teamMemberId: session?.team_member_id || null };
  }

  // Access override set by an Owner/Admin: decides before every role / setting rule.
  const overrideLevel = toAccessOverrideLevel(row?.override_level);
  if (overrideLevel === ACCESS_OVERRIDE_LEVELS.NONE) {
    return { applyFilter: true, teamMemberId: row?.team_member_id || null, phaseIds: [] };
  }
  if (overrideLevel === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT) {
    return { applyFilter: false, teamMemberId: row?.team_member_id || null };
  }

  // Phase-only access ('phases' override, or not a project member and assigned to phases) → only
  // those phases' tasks.
  if (row?.is_phase_only === true) {
    return {
      applyFilter: true,
      teamMemberId: row.team_member_id || null,
      phaseIds: row.assigned_phase_ids || [],
    };
  }

  // 'tasks' override: their assigned tasks plus the granted ones, whatever the project setting or role.
  if (overrideLevel === ACCESS_OVERRIDE_LEVELS.TASKS) {
    return { applyFilter: true, teamMemberId: row?.team_member_id || null };
  }

  if (isAssigneeScopeSessionExempt(session)) {
    return { applyFilter: false, teamMemberId: row?.team_member_id || session?.team_member_id || null };
  }

  if (!row || row.restrict_on !== true) {
    return { applyFilter: false, teamMemberId: row?.team_member_id || null };
  }

  // TVR-17: DB-backed Owner/Admin/Guest + PM exemptions, and anyone assigned to the project itself
  // (Team Leads / Heads included) sees the whole project.
  if (
    row.is_privileged_role === true ||
    row.is_guest === true ||
    row.is_project_manager === true ||
    row.is_project_assignee === true
  ) {
    return { applyFilter: false, teamMemberId: row.team_member_id || null };
  }

  // Assigned only to tasks: those tasks (and the tasks of the phases they are an assignee of).
  return {
    applyFilter: true,
    teamMemberId: row.team_member_id || null,
    includeAssignedPhases: true,
  };
};

/**
 * Resolve whether the requester must be assignee-scoped for a project.
 */
export const resolveAssigneeTaskScope = async (
  userId: string | null | undefined,
  projectId: string | null | undefined,
  session?: IPassportSession | null
): Promise<AssigneeTaskScope> => {
  if (!userId || !projectId) {
    return { applyFilter: false, teamMemberId: null };
  }

  // TVR-17: Owner / Admin bypass from session immediately. Team Leads and guests are checked
  // in the database: an access override may limit them, and a Team Lead may be phase-only.
  if (isSessionExemptForProject(session)) {
    return { applyFilter: false, teamMemberId: session?.team_member_id || null };
  }

  try {
    const result = await db.query(
      `
      SELECT
        ${buildAssigneeScopeColumnsSql("$1", "r_scope")}
      FROM projects p
      LEFT JOIN team_members tm
        ON tm.team_id = p.team_id
       AND tm.user_id = $1
      LEFT JOIN roles r_scope ON r_scope.id = tm.role_id
      WHERE p.id = $2
      LIMIT 1;
      `,
      [userId, projectId]
    );

    return assigneeScopeFromRow(result.rows[0] as IAssigneeScopeRow | undefined, session);
  } catch (error) {
    // Fail closed: deny access + log on DB error (IDOR prevention)
    console.error(
      "[SECURITY] Database error in resolveAssigneeTaskScope",
      { userId, projectId },
      error
    );
    return { applyFilter: true, teamMemberId: null };
  }
};

/** Per-task access columns read by the single-task helpers below (see buildTaskAccessColumnsSql). */
export interface ITaskAccessRow {
  restrict_on: boolean;
  team_member_id: string | null;
  /** Effective access override level (project-access-overrides.ts), null = automatic. */
  override_level: string | null;
  /** Phase-scoped access ('phases' override, or phase-only access). */
  is_phase_only: boolean;
  /** The task (or its parent) is in one of their scoped phases. */
  in_assigned_phase: boolean;
  is_guest: boolean;
  is_privileged_role: boolean;
  is_project_manager: boolean;
  is_directly_assigned: boolean;
  /** Assigned to the project itself (a project member not added only by a task assignment). */
  is_project_assignee?: boolean;
  /** Granted by a 'tasks' override, directly or through its parent task. */
  is_task_granted: boolean;
  /** Parent of a subtask granted to them by a 'tasks' override (context, read-only). */
  is_parent_of_visible_subtask: boolean;
}

/**
 * The columns of ITaskAccessRow. Expects the aliases `t` (tasks), `p` (its project), `t_team` (the
 * project's team), `tm` (the user's team_members row in it, LEFT JOINed) and `r` (its role);
 * `userIdExpression` is the user id (e.g. `$1` or `tm.user_id`).
 */
export const buildTaskAccessColumnsSql = (userIdExpression: string): string => `
        COALESCE(p.restrict_tasks_to_assignee, FALSE) AS restrict_on,
        tm.id AS team_member_id,
        ${buildEffectiveOverrideLevelSql("p.id", "tm", "r")} AS override_level,
        ${buildIsPhaseOnlyAssigneeSql("p.id", "tm", "r")} AS is_phase_only,
        (tm.id IS NOT NULL AND ${buildTaskInAssignedPhasesSql("t.id", "p.id", "tm.id")}) AS in_assigned_phase,
        ${buildGuestExemptSql(userIdExpression, "tm")} AS is_guest,
        (
          t_team.user_id = ${userIdExpression}
          OR COALESCE(r.name, '') IN ('Owner', 'Admin')
        ) AS is_privileged_role,
        EXISTS (
          SELECT 1
          FROM project_members pm
          JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
          WHERE pm.project_id = p.id
            AND pm.team_member_id = tm.id
            AND pal.key = 'PROJECT_MANAGER'
        ) AS is_project_manager,
        EXISTS (
          SELECT 1 FROM tasks_assignees ta
          WHERE ta.task_id = t.id AND ta.team_member_id = tm.id
        ) AS is_directly_assigned,
        (tm.id IS NOT NULL AND ${buildIsProjectAssigneeSql("p.id", "tm.id")}) AS is_project_assignee,
        (tm.id IS NOT NULL AND ${buildTaskGrantedSql("t.id", "tm.id")}) AS is_task_granted,
        (tm.id IS NOT NULL AND ${buildTaskIsParentOfGrantedSql("t.id", "tm.id")}) AS is_parent_of_visible_subtask`;

const TASK_ACCESS_FROM_SQL = `
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      JOIN teams t_team ON t_team.id = p.team_id`;

/** Whether one task is visible ("visible"), outside their scope ("hidden") or in a project they may not see at all ("denied"). */
export type TaskViewDecision = "visible" | "hidden" | "denied";

const isRoleOrSettingExempt = (row: ITaskAccessRow): boolean =>
  row.restrict_on !== true ||
  row.is_guest === true ||
  row.is_project_manager === true ||
  row.is_project_assignee === true ||
  row.is_privileged_role === true;

const overrideOf = (row: ITaskAccessRow): AccessOverrideLevel | null => toAccessOverrideLevel(row.override_level);

/**
 * Whether the user sees the task (pure; same rules as resolveAssigneeTaskScope). `sessionExempt` is
 * isAssigneeScopeSessionExempt(session) (Owners/Admins never reach this: they always see the task).
 */
export const taskViewFromRow = (row: ITaskAccessRow | undefined, sessionExempt: boolean): TaskViewDecision => {
  if (!row) return "hidden";
  const override = overrideOf(row);
  if (override === ACCESS_OVERRIDE_LEVELS.NONE) return "denied";
  if (override === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT) return "visible";
  if (row.is_phase_only === true) return row.in_assigned_phase === true ? "visible" : "hidden";
  const isVisible =
    row.is_directly_assigned === true || row.is_task_granted === true || row.is_parent_of_visible_subtask === true;
  if (override === ACCESS_OVERRIDE_LEVELS.TASKS) return isVisible ? "visible" : "hidden";
  if (sessionExempt || isRoleOrSettingExempt(row)) return "visible";
  // restrict_tasks_to_assignee, assigned only to tasks: their own tasks and every task of the phases
  // they are an assignee of.
  return isVisible || row.in_assigned_phase === true ? "visible" : "hidden";
};

/** Whether the user may change the task (pure; TVR-13: parent-context viewers may not). */
export const taskEditFromRow = (row: ITaskAccessRow | undefined, sessionExempt: boolean): boolean => {
  if (!row) return false;
  const override = overrideOf(row);
  if (override === ACCESS_OVERRIDE_LEVELS.NONE) return false;
  if (override === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT) return true;
  // Phase-scoped access: may work on the tasks of their phases, nothing else.
  if (row.is_phase_only === true) return row.in_assigned_phase === true;
  if (override === ACCESS_OVERRIDE_LEVELS.TASKS) {
    return row.is_directly_assigned === true || row.is_task_granted === true;
  }
  if (sessionExempt || isRoleOrSettingExempt(row)) return true;
  return row.is_directly_assigned === true || row.in_assigned_phase === true;
};

/** Parent-context read-only flag for one task (pure; false when they may edit it or cannot see it). */
export const taskReadonlyFromRow = (row: ITaskAccessRow | undefined, sessionExempt: boolean): boolean => {
  if (!row) return false;
  const override = overrideOf(row);
  if (override === ACCESS_OVERRIDE_LEVELS.NONE || override === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT) return false;
  // Phase-scoped viewers work on every task of their phases; other tasks are not visible at all.
  if (row.is_phase_only === true) return false;
  const isOwn = row.is_directly_assigned === true || row.is_task_granted === true;
  if (override === ACCESS_OVERRIDE_LEVELS.TASKS) return !isOwn && row.is_parent_of_visible_subtask === true;
  if (sessionExempt || isRoleOrSettingExempt(row)) return false;
  return (
    !isOwn &&
    row.in_assigned_phase !== true &&
    row.is_parent_of_visible_subtask === true
  );
};

const resolveTaskView = async (
  userId: string,
  taskId: string,
  session?: IPassportSession | null
): Promise<TaskViewDecision> => {
  const result = await db.query(
    `
      SELECT ${buildTaskAccessColumnsSql("$1")}
      ${TASK_ACCESS_FROM_SQL}
      LEFT JOIN team_members tm
        ON tm.team_id = p.team_id
       AND tm.user_id = $1
      LEFT JOIN roles r ON r.id = tm.role_id
      WHERE t.id = $2
      LIMIT 1;
      `,
    [userId, taskId]
  );
  return taskViewFromRow(result.rows[0] as ITaskAccessRow | undefined, isAssigneeScopeSessionExempt(session));
};

/**
 * Whether the user may see a specific task under assignee-scope rules (and access overrides).
 */
export const canUserViewTask = async (
  userId: string | null | undefined,
  taskId: string | null | undefined,
  session?: IPassportSession | null
): Promise<boolean> => {
  if (!userId || !taskId) return false;

  if (isSessionExemptForProject(session)) {
    return true;
  }

  try {
    return (await resolveTaskView(userId, taskId, session)) === "visible";
  } catch (error) {
    // Fail closed: deny access + log on DB error (IDOR prevention)
    console.error(
      `[SECURITY] Database error in canUserViewTask for userId=${userId}, taskId=${taskId}:`,
      error
    );
    return false;
  }
};

/**
 * Batched form of canUserViewTask — one query for many candidate userIds
 * instead of one round-trip per user. Used by emitToTaskVisibleProjectMembers
 * so broadcasting a single task event to a project room doesn't serially
 * query the DB once per connected socket.
 */
export const getUsersWhoCanViewTask = async (
  userIds: string[],
  taskId: string | null | undefined
): Promise<Set<string>> => {
  const viewable = new Set<string>();
  if (!taskId || !userIds.length) return viewable;

  try {
    const result = await db.query(
      `
      SELECT
        tm.user_id,
        ${buildTaskAccessColumnsSql("tm.user_id")}
      ${TASK_ACCESS_FROM_SQL}
      JOIN team_members tm
        ON tm.team_id = p.team_id
       AND tm.user_id = ANY($1::uuid[])
      LEFT JOIN roles r ON r.id = tm.role_id
      WHERE t.id = $2;
      `,
      [userIds, taskId]
    );

    for (const row of result.rows as Array<ITaskAccessRow & { user_id: string }>) {
      // The DB-level Owner/Admin flag stands in for the session here.
      if (taskViewFromRow(row, false) === "visible") viewable.add(row.user_id);
    }
  } catch (error) {
    // Fail closed: on DB error, treat as no one visible (IDOR prevention)
    console.error(
      `[SECURITY] Database error in getUsersWhoCanViewTask for taskId=${taskId}:`,
      error
    );
  }

  return viewable;
};

/**
 * Single-query check for multiple tasks:
 * Resolves whether `userId` has permission to edit all tasks in `taskIds`.
 */
export const canUserEditTasks = async (
  userId: string | null | undefined,
  taskIds: string[],
  session?: IPassportSession | null,
  client?: PoolClient
): Promise<boolean> => {
  if (!userId || !Array.isArray(taskIds) || taskIds.length === 0) return false;

  if (isSessionExemptForProject(session)) {
    return true;
  }

  try {
    const result = await (client ?? db).query(
      `
      SELECT
        t.id,
        ${buildTaskAccessColumnsSql("$1")}
      ${TASK_ACCESS_FROM_SQL}
      LEFT JOIN team_members tm
        ON tm.team_id = p.team_id
       AND tm.user_id = $1
      LEFT JOIN roles r ON r.id = tm.role_id
      WHERE t.id = ANY($2::UUID[]);
      `,
      [userId, taskIds]
    );

    if (result.rows.length !== taskIds.length) return false;

    const isSessionExempt = isAssigneeScopeSessionExempt(session);
    return (result.rows as ITaskAccessRow[]).every((row) => taskEditFromRow(row, isSessionExempt));
  } catch (error) {
    console.error(
      `[SECURITY] Database error in canUserEditTasks for userId=${userId}:`,
      error
    );
    return false;
  }
};

/**
 * Whether the user may mutate a task under assignee-scope rules (TVR-13).
 * Direct assignees (including any of multiple — TVR-14) may edit.
 * Parent-context-only and notification-exception viewers may view but not edit.
 */
export const canUserEditTask = async (
  userId: string | null | undefined,
  taskId: string | null | undefined,
  session?: IPassportSession | null,
  client?: PoolClient
): Promise<boolean> => {
  if (!taskId) return false;
  return canUserEditTasks(userId, [taskId], session, client);
};

/** Inverse of canUserEditTask for socket/API early-returns. */
export const isAssigneeScopeEditRestrictedForTask = async (
  userId: string | null | undefined,
  taskId: string | null | undefined,
  session?: IPassportSession | null
): Promise<boolean> => {
  return !(await canUserEditTask(userId, taskId, session));
};

/**
 * Parent-context read-only flag for a single task (for /info responses).
 * False when setting is off, user is exempt, or user is directly assigned.
 */
export const isAssigneeScopeReadonlyForTask = async (
  userId: string | null | undefined,
  taskId: string | null | undefined,
  session?: IPassportSession | null
): Promise<boolean> => {
  if (!userId || !taskId) return false;

  if (isSessionExemptForProject(session)) {
    return false;
  }

  try {
    const result = await db.query(
      `
      SELECT ${buildTaskAccessColumnsSql("$1")}
      ${TASK_ACCESS_FROM_SQL}
      LEFT JOIN team_members tm
        ON tm.team_id = p.team_id
       AND tm.user_id = $1
      LEFT JOIN roles r ON r.id = tm.role_id
      WHERE t.id = $2
      LIMIT 1;
      `,
      [userId, taskId]
    );

    return taskReadonlyFromRow(result.rows[0] as ITaskAccessRow | undefined, isAssigneeScopeSessionExempt(session));
  } catch (error) {
    // Fail closed: deny access + log on DB error (IDOR prevention)
    console.error(
      `[SECURITY] Database error in isAssigneeScopeReadonlyForTask for userId=${userId}, taskId=${taskId}:`,
      error
    );
    return true; // Treat as read-only (conservative)
  }
};

export const TASK_ASSIGNEE_RESTRICTED_CODE = "TASK_ASSIGNEE_RESTRICTED";
export const TASK_ASSIGNEE_READONLY_CODE = "TASK_ASSIGNEE_READONLY";

/**
 * True when the user has an in-app notification for the task, or was @mentioned
 * on a comment on that task. Used for TVR-12 single-task view exception.
 */
export const hasNotificationOrMentionTaskAccess = async (
  userId: string | null | undefined,
  taskId: string | null | undefined
): Promise<boolean> => {
  if (!userId || !taskId) return false;

  try {
    const result = await db.query(
      `
      SELECT (
        EXISTS (
          SELECT 1
          FROM user_notifications
          WHERE user_id = $1
            AND task_id = $2
        )
        OR EXISTS (
          SELECT 1
          FROM task_comment_mentions tcm
          JOIN task_comments tc ON tc.id = tcm.comment_id
          JOIN team_members tm ON tm.id = tcm.informed_by
          WHERE tc.task_id = $2
            AND tm.user_id = $1
        )
      ) AS has_access;
      `,
      [userId, taskId]
    );

    return result.rows[0]?.has_access === true;
  } catch {
    return false;
  }
};

export interface TaskDetailAccessOptions {
  /**
   * When true, the notification/mention exception only applies if the request
   * carries from=notification|mention (deep-link / that URL only).
   */
  requireNotificationLink?: boolean;
  notificationLinkFrom?: string | null;
}

/**
 * Detail/API access under assignee-scope: visible assignee tasks, or the
 * notification/mention exception (optionally gated by the deep-link signal).
 */
export const canUserAccessTaskDetail = async (
  userId: string | null | undefined,
  taskId: string | null | undefined,
  session?: IPassportSession | null,
  options?: TaskDetailAccessOptions
): Promise<boolean> => {
  if (!userId || !taskId) return false;
  if (isSessionExemptForProject(session)) return true;

  let view: TaskViewDecision;
  try {
    view = await resolveTaskView(userId, taskId, session);
  } catch (error) {
    // Fail closed: deny access + log on DB error (IDOR prevention)
    console.error(
      `[SECURITY] Database error in canUserAccessTaskDetail for userId=${userId}, taskId=${taskId}:`,
      error
    );
    return false;
  }
  if (view === "visible") return true;
  // An access override of 'none' takes the whole project away: no notification/mention exception.
  if (view === "denied") return false;

  const hasProof = await hasNotificationOrMentionTaskAccess(userId, taskId);
  if (!hasProof) {
    return false;
  }

  if (!options?.requireNotificationLink) {
    return true;
  }

  const from = (options.notificationLinkFrom || "").toLowerCase();
  return from === "notification" || from === "mention";
};

const getIoFromSocketOrServer = (ioOrSocket: Server | Socket): Server | null => {
  if ("sockets" in ioOrSocket && typeof (ioOrSocket as Server).in === "function") {
    return ioOrSocket as Server;
  }
  return (ioOrSocket as Socket).nsp?.server || null;
};

/** Resolve the authenticated user id from a connected socket's session. */
const getUserIdFromConnectedClient = (client: {
  id: string;
  request?: { session?: { passport?: { user?: { id?: string } } } };
}): string | null => {
  return client.request?.session?.passport?.user?.id || null;
};

/**
 * Emit a task event only to project-room members who are allowed to see the task.
 * When the project setting is OFF, falls back to a normal room broadcast.
 */
export const emitToTaskVisibleProjectMembers = async (
  ioOrSocket: Server | Socket,
  projectId: string,
  taskId: string,
  event: string,
  payload: unknown,
  options?: { excludeSocketId?: string }
): Promise<void> => {
  if (!projectId || !taskId || !event) return;

  try {
    // Filter per viewer when the assignee scope is on, when someone has phase-only access, or when
    // an access override limits someone (they must not receive payloads of tasks outside their scope).
    const restrictResult = await db.query(
      `SELECT (
         COALESCE(p.restrict_tasks_to_assignee, FALSE)
         OR ${buildProjectHasPhaseOnlyAssigneesSql("p")}
         OR ${buildProjectHasLimitingOverridesSql("p")}
       ) AS restrict_on
       FROM projects p WHERE p.id = $1 LIMIT 1;`,
      [projectId]
    );
    const restrictOn = restrictResult.rows[0]?.restrict_on === true;

    const io = getIoFromSocketOrServer(ioOrSocket);
    if (!io) return;

    if (!restrictOn) {
      if (options?.excludeSocketId) {
        io.to(projectId).except(options.excludeSocketId).emit(event, payload);
      } else {
        io.to(projectId).emit(event, payload);
      }
      return;
    }

    const clients = await io.in(projectId).fetchSockets();
    if (!clients.length) return;

    // Prefer live session identity over users.socket_id. After a silent reconnect
    // the DB column can be NULL/stale while the socket is still authenticated and
    // correctly joined to the project room — looking up by socket_id alone would
    // silently drop those peers from real-time updates.
    const userBySocketId = new Map<string, string>();
    for (const client of clients) {
      const sessionUserId = getUserIdFromConnectedClient(client);
      if (sessionUserId) {
        userBySocketId.set(client.id, sessionUserId);
      }
    }

    const missingSocketIds = clients
      .map((client) => client.id)
      .filter((id) => !userBySocketId.has(id));

    if (missingSocketIds.length) {
      const usersResult = await db.query(
        `
        SELECT u.id, u.socket_id
        FROM users u
        WHERE u.socket_id = ANY($1::text[]);
        `,
        [missingSocketIds]
      );

      for (const row of usersResult.rows) {
        if (row.socket_id && row.id) {
          userBySocketId.set(row.socket_id, row.id);
        }
      }
    }

    const candidateUserIds = Array.from(new Set(userBySocketId.values()));
    const viewableUserIds = await getUsersWhoCanViewTask(candidateUserIds, taskId);

    for (const client of clients) {
      if (options?.excludeSocketId && client.id === options.excludeSocketId) {
        continue;
      }

      const userId = userBySocketId.get(client.id);
      if (!userId) continue;

      if (viewableUserIds.has(userId)) {
        client.emit(event, payload);
      }
    }
  } catch (error) {
    // Fail closed: log error and don't broadcast on DB failure (IDOR prevention)
    console.error(
      `[SECURITY] Database error in emitToTaskVisibleProjectMembers for projectId=${projectId}, taskId=${taskId}:`,
      error
    );
  }
};
