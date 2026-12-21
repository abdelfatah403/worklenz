/**
 * Project access overrides (Admin Center > Access Overview > Edit).
 *
 * An Owner/Admin can set, per person and per project, how much of the project the person sees,
 * whatever their membership, role or phase assignments say. This is VISIBILITY only: it never
 * changes who is responsible for a phase (project_phase_assignees) or assigned to a task
 * (tasks_assignees).
 *
 * Tables (migration 1794260070000_create_project_access_overrides):
 * - project_access_overrides (project_id, team_member_id, level)
 * - project_access_phase_grants (project_id, team_member_id, phase_id), used by level 'phases'
 * - project_access_task_grants (project_id, team_member_id, task_id), used by level 'tasks'
 *
 * Levels:
 * - whole_project: opens the project and sees every task, even with "Show only assigned tasks to
 *   members" on and even as a Team Lead limited in the Phase grouping. Someone who is not a project
 *   member gets the rights of a plain project Member there.
 * - phases: sees only the tasks (and subtasks) of the granted phases plus the phases they are an
 *   assignee of; the phase list shows only those phases. Member or not.
 * - tasks: sees only the granted tasks plus the tasks they are assigned to (and the subtasks of the
 *   granted tasks, and the parents of visible subtasks for context). Member or not.
 * - none: no access to the project at all, even as a project member, phase assignee or Team Lead.
 *
 * Rules applied to every level (see buildEffectiveOverrideLevelSql):
 * - Owners and Admins are never limited: their override, if any, is ignored.
 * - A guest never gets more than their guest rights: on a project they are not a member of (where
 *   they have nothing), only 'none' applies.
 * - No row: today's behaviour, derived from membership, role and phase assignment ("Automatic").
 *
 * These SQL builders are used by the shared access helpers (project-access.ts,
 * assignee-task-scope.ts, phase-visibility.ts, phase-only-access.ts, project-role-permissions.ts)
 * so that every surface (project lists, task List/Board/Roadmap, search, task detail, sockets,
 * phase list, View as, Access Overview) honours an override. Everything is read from the database
 * on every request.
 */

import db from "../config/db";
import { buildTaskLineagePhaseIdsSql } from "./task-phase-lineage";

export const ACCESS_OVERRIDE_LEVELS = {
  WHOLE_PROJECT: "whole_project",
  PHASES: "phases",
  TASKS: "tasks",
  NONE: "none",
} as const;

export type AccessOverrideLevel = (typeof ACCESS_OVERRIDE_LEVELS)[keyof typeof ACCESS_OVERRIDE_LEVELS];

export const ACCESS_OVERRIDE_LEVEL_VALUES: AccessOverrideLevel[] = Object.values(ACCESS_OVERRIDE_LEVELS);

export const isAccessOverrideLevel = (value: unknown): value is AccessOverrideLevel =>
  typeof value === "string" && (ACCESS_OVERRIDE_LEVEL_VALUES as string[]).includes(value);

/** A level read from a row (unknown strings are ignored: fail back to automatic). */
export const toAccessOverrideLevel = (value: unknown): AccessOverrideLevel | null =>
  isAccessOverrideLevel(value) ? value : null;

/** True for the levels that limit what the person sees inside the project (phases / tasks). */
export const isScopedOverrideLevel = (
  level: AccessOverrideLevel | null | undefined
): level is typeof ACCESS_OVERRIDE_LEVELS.PHASES | typeof ACCESS_OVERRIDE_LEVELS.TASKS =>
  level === ACCESS_OVERRIDE_LEVELS.PHASES || level === ACCESS_OVERRIDE_LEVELS.TASKS;

/** SQL boolean: the role aliased `roleAlias` is an Owner or Admin role (never limited). */
const buildIsAdminRoleSql = (roleAlias: string): string =>
  `(COALESCE(${roleAlias}.owner, FALSE) = TRUE OR COALESCE(${roleAlias}.name, '') IN ('Owner', 'Admin'))`;

/**
 * SQL text expression: the override level that applies to team member `teamMemberAlias` (a
 * `team_members` row, may be NULL from a LEFT JOIN) with role `roleAlias` on project
 * `projectExpression`, or NULL for "automatic". NULL for Owners/Admins and inactive members; for a
 * guest who is not a project member only 'none' applies (never above their guest rights).
 */
export const buildEffectiveOverrideLevelSql = (
  projectExpression: string,
  teamMemberAlias: string,
  roleAlias: string
): string => `(
  CASE
    WHEN ${teamMemberAlias}.id IS NULL THEN NULL
    WHEN COALESCE(${teamMemberAlias}.active, FALSE) = FALSE THEN NULL
    WHEN ${buildIsAdminRoleSql(roleAlias)} THEN NULL
    ELSE (
      SELECT CASE
               WHEN pao_ef.level <> 'none'
                 AND COALESCE(${teamMemberAlias}.is_guest, FALSE) = TRUE
                 AND NOT EXISTS (
                   SELECT 1 FROM project_members pm_ef
                   WHERE pm_ef.project_id = ${projectExpression}
                     AND pm_ef.team_member_id = ${teamMemberAlias}.id
                 )
               THEN NULL
               ELSE pao_ef.level
             END
      FROM project_access_overrides pao_ef
      WHERE pao_ef.project_id = ${projectExpression}
        AND pao_ef.team_member_id = ${teamMemberAlias}.id
    )
  END
)`;

/**
 * SQL text expression: the effective override level of user `userIdExpression` on project
 * `projectExpression` (in that project's team). Self-contained (looks up the team member and role).
 */
export const buildUserEffectiveOverrideLevelSql = (
  projectExpression: string,
  userIdExpression: string
): string => `(
  SELECT ${buildEffectiveOverrideLevelSql(projectExpression, "tm_uo", "r_uo")}
  FROM projects p_uo
  JOIN team_members tm_uo ON tm_uo.team_id = p_uo.team_id AND tm_uo.user_id = ${userIdExpression}
  LEFT JOIN roles r_uo ON r_uo.id = tm_uo.role_id
  WHERE p_uo.id = ${projectExpression}
  LIMIT 1
)`;

/**
 * SQL selecting the phases granted to team member `teamMemberIdExpression` by a 'phases' override
 * on project `projectExpression`. Use inside `IN (...)`, `UNION` or `ARRAY(...)`.
 */
export const buildGrantedPhaseIdsSql = (projectExpression: string, teamMemberIdExpression: string): string => `
  SELECT papg_g.phase_id
  FROM project_access_phase_grants papg_g
  JOIN project_access_overrides pao_g
    ON pao_g.project_id = papg_g.project_id
   AND pao_g.team_member_id = papg_g.team_member_id
   AND pao_g.level = 'phases'
  WHERE papg_g.project_id = ${projectExpression}
    AND papg_g.team_member_id = ${teamMemberIdExpression}
`;

/**
 * SQL selecting the task ids granted to team member `teamMemberIdExpression` by a 'tasks' override,
 * in any project of their team (a grant always points at a task of the override's project). Use
 * inside `IN (...)`.
 */
export const buildGrantedTaskIdsSql = (teamMemberIdExpression: string): string => `
  SELECT patg_g.task_id
  FROM project_access_task_grants patg_g
  JOIN project_access_overrides pao_tg
    ON pao_tg.project_id = patg_g.project_id
   AND pao_tg.team_member_id = patg_g.team_member_id
   AND pao_tg.level = 'tasks'
  WHERE patg_g.team_member_id = ${teamMemberIdExpression}
`;

/**
 * SQL boolean: the task is granted to the member (a 'tasks' override), directly or through its
 * parent task (granting a task grants its subtasks). Such a task is theirs to work on.
 */
export const buildTaskGrantedSql = (taskIdExpression: string, teamMemberIdExpression: string): string => `(
  ${taskIdExpression} IN (${buildGrantedTaskIdsSql(teamMemberIdExpression)})
  OR EXISTS (
    SELECT 1 FROM tasks t_gp
    WHERE t_gp.id = ${taskIdExpression}
      AND t_gp.parent_task_id IN (${buildGrantedTaskIdsSql(teamMemberIdExpression)})
  )
)`;

/**
 * SQL boolean: the task is the parent of a subtask granted to the member (shown for context, like
 * the parent of an assigned subtask, but not theirs to edit).
 */
export const buildTaskIsParentOfGrantedSql = (taskIdExpression: string, teamMemberIdExpression: string): string => `
  EXISTS (
    SELECT 1 FROM tasks st_gp
    WHERE st_gp.parent_task_id = ${taskIdExpression}
      AND st_gp.id IN (${buildGrantedTaskIdsSql(teamMemberIdExpression)})
  )`;

/** Same recursion depth limit as the `team_lead_managed_members` view and my-team-scope.ts. */
const MAX_REPORTS_DEPTH = 10;

/**
 * SQL subquery: the team member `teamMemberIdExpression` plus everyone below them in the reports-to
 * chain (directly or through other members), so a Team Lead / Head covers their whole team.
 */
export const buildMemberAndReportsIdsSql = (teamMemberIdExpression: string): string => `
  WITH RECURSIVE scope_chain(id, level) AS (
    SELECT ${teamMemberIdExpression}, 0
    UNION
    SELECT tm_sc.id, sc.level + 1
    FROM team_members tm_sc
    JOIN scope_chain sc ON tm_sc.reports_to_member_id = sc.id
    WHERE sc.level < ${MAX_REPORTS_DEPTH}
  )
  SELECT id FROM scope_chain WHERE id IS NOT NULL`;

/**
 * SQL boolean: the task (or, for a subtask, its parent task) is in a phase the team member is an
 * assignee of (`project_phase_assignees` or the legacy `project_phases.default_assignee_id`), in a project
 * with phase assignees turned on (same rule as buildAssignedPhaseIdsSql in phase-only-access.ts).
 * Works across projects: the phase is reached through the task.
 */
export const buildTaskInMemberAssignedPhasesSql = (
  taskIdExpression: string,
  teamMemberIdExpression: string
): string => `EXISTS (
    SELECT 1
    FROM (${buildTaskLineagePhaseIdsSql(taskIdExpression, "map")}) tp_map
    JOIN project_phases pp_map ON pp_map.id = tp_map.phase_id
    JOIN projects p_map ON p_map.id = pp_map.project_id
    WHERE p_map.phase_assignees_enabled IS TRUE
      AND (
        pp_map.default_assignee_id = ${teamMemberIdExpression}
        OR EXISTS (
          SELECT 1 FROM project_phase_assignees ppa_map
          WHERE ppa_map.phase_id = pp_map.id
            AND ppa_map.team_member_id = ${teamMemberIdExpression}
        )
      )
  )`;

/**
 * SQL boolean: the team member is assigned to the PROJECT itself: they have a `project_members` row
 * that was not created by a task assignment (`added_via_task_assignment` FALSE: Members tab, Team Leads,
 * creator, templates). With `restrict_tasks_to_assignee` ON such a person sees the whole project; a
 * person added only by being assigned to a task does not (they see their task(s)).
 */
export const buildIsProjectAssigneeSql = (
  projectIdExpression: string,
  teamMemberIdExpression: string
): string => `EXISTS (
    SELECT 1 FROM project_members pm_pj
    WHERE pm_pj.project_id = ${projectIdExpression}
      AND pm_pj.team_member_id = ${teamMemberIdExpression}
      AND pm_pj.added_via_task_assignment IS FALSE
  )`;

/**
 * SQL predicate behind buildAssigneeVisibleTasksClause for any team member id expression: the task is
 * assigned to the member, or (with a 'tasks' access override) it is granted to them, a subtask of a
 * granted task, or the parent of a granted subtask. With `includeAssignedPhases` (the
 * `restrict_tasks_to_assignee` scope of someone assigned only to tasks) it is also visible when it (or
 * its parent) is in a phase they are an assignee of: a phase assignee sees every task of that phase.
 * The parent of an assigned subtask is NOT included otherwise: such a subtask is listed on its own
 * (with its parent's name for context) and the parent stays hidden.
 */
/**
 * SQL selecting the team members who report to team member `teamMemberIdExpression`, directly or
 * through others (the `team_lead_managed_members` view). Empty unless that person is a Team Lead.
 * Use inside `IN (...)`.
 */
export const buildTeamLeadReportsSql = (teamMemberIdExpression: string): string => `
    SELECT tlmm.managed_member_id
    FROM team_lead_managed_members tlmm
    WHERE tlmm.manager_id = ${teamMemberIdExpression}`;

/**
 * SQL boolean: the team member is a reporter of the task (task_reporters). A reporter follows the task:
 * they see it and may comment, but being a reporter gives no right to change it.
 */
export const buildTaskReporterSql = (taskIdExpression: string, teamMemberIdExpression: string): string => `(
  ${taskIdExpression} IN (
    SELECT trep.task_id FROM task_reporters trep
    WHERE trep.team_member_id = ${teamMemberIdExpression}
  )
)`;

/** Subtasks can hold subtasks; this many levels of parents are looked at, far more than are used. */
const MAX_PARENT_DEPTH = 5;

/**
 * SQL boolean: the task is assigned to the team member, or one of its parent tasks is: whoever has a
 * task has its subtasks too, without being assigned to each. With `includeReports`, an assignment to
 * someone who reports to them (a Team Lead's team) counts as well.
 */
export const buildTaskAssignedSql = (
  taskIdExpression: string,
  teamMemberIdExpression: string,
  includeReports = true
): string => `EXISTS (
    WITH RECURSIVE lineage(id, parent_task_id, depth) AS (
      SELECT t_lin.id, t_lin.parent_task_id, 0 FROM tasks t_lin WHERE t_lin.id = ${taskIdExpression}
      UNION ALL
      SELECT parent_lin.id, parent_lin.parent_task_id, lineage.depth + 1
      FROM tasks parent_lin
      JOIN lineage ON parent_lin.id = lineage.parent_task_id
      WHERE lineage.depth < ${MAX_PARENT_DEPTH}
    )
    SELECT 1
    FROM lineage
    JOIN tasks_assignees ta_lin ON ta_lin.task_id = lineage.id
    WHERE ta_lin.team_member_id = ${teamMemberIdExpression}${
      includeReports ? `
       OR ta_lin.team_member_id IN (${buildTeamLeadReportsSql(teamMemberIdExpression)})` : ""
    }
  )`;

export const buildMemberVisibleTasksSql = (
  taskIdExpression: string,
  teamMemberIdExpression: string,
  includeAssignedPhases = false
): string => {
  const p = teamMemberIdExpression;
  return `(
    ${buildTaskAssignedSql(taskIdExpression, p)}
    OR ${buildTaskReporterSql(taskIdExpression, p)}
    OR ${buildTaskGrantedSql(taskIdExpression, p)}
    OR ${buildTaskIsParentOfGrantedSql(taskIdExpression, p)}${
      includeAssignedPhases ? `
    OR ${buildTaskInMemberAssignedPhasesSql(taskIdExpression, p)}` : ""
    }
  )`;
};

/**
 * SQL boolean: project aliased `projectAlias` has an override that limits someone ('phases',
 * 'tasks' or 'none'), so project-room broadcasts must be filtered per viewer.
 */
export const buildProjectHasLimitingOverridesSql = (projectAlias: string): string => `EXISTS (
  SELECT 1 FROM project_access_overrides pao_lim
  WHERE pao_lim.project_id = ${projectAlias}.id
    AND pao_lim.level IN ('phases', 'tasks', 'none')
)`;

/**
 * The effective access override level of the user on the project (null = automatic, and always null
 * for Owners/Admins). Read from the database on every call.
 */
export const resolveUserOverrideLevel = async (
  userId: string | null | undefined,
  projectId: string | null | undefined
): Promise<AccessOverrideLevel | null> => {
  if (!userId || !projectId) return null;
  const result = await db.query(
    `SELECT ${buildUserEffectiveOverrideLevelSql("$2::UUID", "$1::UUID")} AS level`,
    [userId, projectId]
  );
  return toAccessOverrideLevel(result.rows[0]?.level);
};
