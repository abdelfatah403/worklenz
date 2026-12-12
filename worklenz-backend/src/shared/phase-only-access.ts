import db from "../config/db";
import {
  ACCESS_OVERRIDE_LEVELS,
  AccessOverrideLevel,
  buildEffectiveOverrideLevelSql,
  buildGrantedPhaseIdsSql,
  toAccessOverrideLevel,
} from "./project-access-overrides";

/**
 * Phase-only project access.
 *
 * A person who is NOT a member of a project (no `project_members` row) can still be assigned to one
 * or more of its phases (`project_phase_assignees`, plus the legacy `project_phases.default_assignee_id`).
 * Such a person gets "phase-scoped" access to the project:
 *
 * - the project shows up in their project lists and can be opened;
 * - they only see the tasks (and subtasks) of the phases they are assigned to, in every task surface;
 * - in the phase list / Phase grouping they only see those phases;
 * - they work on those tasks like a plain project Member, with no settings, members, finance,
 *   phase management or Insights.
 *
 * Who qualifies (all must hold, re-read on every request):
 * - an active, non-guest member of the project's team who is not the team owner, an Owner or an Admin
 *   (those already see every project);
 * - not a project member (a project member, e.g. a Team Lead added through Settings > Team Leads, keeps
 *   seeing the whole project as before);
 * - the project has phase assignees turned on (`projects.phase_assignees_enabled`): turning the feature
 *   off removes phase-only access, so hidden leftover assignments never grant anything;
 * - they are an assignee of at least one phase of that project.
 *
 * Removing someone from a phase removes their access to it at once (nothing is cached across requests).
 *
 * Access overrides (project-access-overrides.ts) take precedence: a 'phases' override gives the same
 * phase-scoped access (member or not) to the granted phases plus the phases they are an assignee of,
 * and any other override ('whole_project', 'tasks', 'none') turns phase-only access off.
 */

/**
 * SQL that selects the phase ids of project `projectIdExpression` that team member `teamMemberIdExpression`
 * is assigned to (junction table + legacy single default assignee). Only phases of a project with phase
 * assignees enabled are returned. Use inside `IN (...)`, `EXISTS (...)` or `ARRAY(...)`.
 */
export const buildAssignedPhaseIdsSql = (
  projectIdExpression: string,
  teamMemberIdExpression: string
): string => `
  SELECT pp_pa.id
  FROM project_phases pp_pa
  JOIN projects p_pa ON p_pa.id = pp_pa.project_id
  WHERE pp_pa.project_id = ${projectIdExpression}
    AND p_pa.phase_assignees_enabled IS TRUE
    AND (
      pp_pa.default_assignee_id = ${teamMemberIdExpression}
      OR EXISTS (
        SELECT 1 FROM project_phase_assignees ppa_pa
        WHERE ppa_pa.phase_id = pp_pa.id
          AND ppa_pa.team_member_id = ${teamMemberIdExpression}
      )
    )
`;

/**
 * SQL selecting the phases team member `teamMemberIdExpression` sees through phase-scoped access to
 * project `projectIdExpression`: the phases they are an assignee of (buildAssignedPhaseIdsSql) plus the
 * phases granted by a 'phases' access override. Use inside `IN (...)`, `EXISTS (...)` or `ARRAY(...)`.
 */
export const buildScopedPhaseIdsSql = (
  projectIdExpression: string,
  teamMemberIdExpression: string
): string => `
  ${buildAssignedPhaseIdsSql(projectIdExpression, teamMemberIdExpression)}
  UNION
  ${buildGrantedPhaseIdsSql(projectIdExpression, teamMemberIdExpression)}
`;

/**
 * SQL boolean: team member `teamMemberAlias` (a `team_members` row of the project's team, joined with its
 * `roles` row as `roleAlias`) has phase-scoped access to project `projectIdExpression`: a 'phases' access
 * override (member or not), or, with no override, phase-only access (not a project member, not a guest,
 * an assignee of phases of the project).
 * The Owner role (`roles.owner`) and the Admin role are excluded: they already see every project.
 */
export const buildIsPhaseOnlyAssigneeSql = (
  projectIdExpression: string,
  teamMemberAlias: string,
  roleAlias: string
): string => {
  const override = buildEffectiveOverrideLevelSql(projectIdExpression, teamMemberAlias, roleAlias);
  return `(
  ${teamMemberAlias}.id IS NOT NULL
  AND COALESCE(${teamMemberAlias}.active, FALSE) = TRUE
  AND COALESCE(${roleAlias}.owner, FALSE) = FALSE
  AND COALESCE(${roleAlias}.name, '') NOT IN ('Owner', 'Admin')
  AND (
    COALESCE(${override} = '${ACCESS_OVERRIDE_LEVELS.PHASES}', FALSE)
    OR (
      ${override} IS NULL
      AND COALESCE(${teamMemberAlias}.is_guest, FALSE) = FALSE
      AND NOT EXISTS (
        SELECT 1 FROM project_members pm_pa
        WHERE pm_pa.project_id = ${projectIdExpression}
          AND pm_pa.team_member_id = ${teamMemberAlias}.id
      )
      AND EXISTS (${buildAssignedPhaseIdsSql(projectIdExpression, `${teamMemberAlias}.id`)})
    )
  )
)`;
};

/**
 * SQL boolean: the user may see project `projectIdExpression` in their project lists (and open it):
 * an access override other than 'none', or, with no override, project membership or phase-only access.
 * Replaces `is_member_of_project(...) OR <phase-only>` in project list filters for non-admins.
 */
export const buildUserCanListProjectSql = (
  projectIdExpression: string,
  userIdExpression: string,
  teamIdExpression: string
): string => {
  const override = buildEffectiveOverrideLevelSql(projectIdExpression, "tm_cl", "r_cl");
  return `EXISTS (
  SELECT 1
  FROM team_members tm_cl
  LEFT JOIN roles r_cl ON r_cl.id = tm_cl.role_id
  WHERE tm_cl.user_id = ${userIdExpression}
    AND tm_cl.team_id = ${teamIdExpression}
    AND (
      COALESCE(${override} IN ('${ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT}', '${ACCESS_OVERRIDE_LEVELS.PHASES}', '${ACCESS_OVERRIDE_LEVELS.TASKS}'), FALSE)
      OR (
        ${override} IS NULL
        AND (
          EXISTS (
            SELECT 1 FROM project_members pm_cl
            WHERE pm_cl.project_id = ${projectIdExpression}
              AND pm_cl.team_member_id = tm_cl.id
          )
          OR ${buildIsPhaseOnlyAssigneeSql(projectIdExpression, "tm_cl", "r_cl")}
        )
      )
    )
)`;
};

/**
 * SQL boolean: the user (`userIdExpression`) has phase-only access to project `projectIdExpression`
 * in team `teamIdExpression`. Self-contained, for project list filters such as
 * `AND (is_member_of_project(...) OR <this>)`.
 */
export const buildUserIsPhaseOnlyAssigneeSql = (
  projectIdExpression: string,
  userIdExpression: string,
  teamIdExpression: string
): string => `EXISTS (
  SELECT 1
  FROM team_members tm_po
  JOIN roles r_po ON r_po.id = tm_po.role_id
  WHERE tm_po.user_id = ${userIdExpression}
    AND tm_po.team_id = ${teamIdExpression}
    AND ${buildIsPhaseOnlyAssigneeSql(projectIdExpression, "tm_po", "r_po")}
)`;

/**
 * SQL boolean: the task is in one of the phases bound to `phaseIdsParam` (a `UUID[]` placeholder such as
 * `$3`), either through its own phase or, for a subtask, through its parent task's phase.
 */
export const buildTaskInPhasesClause = (
  taskIdExpression: string,
  phaseIdsParam: string
): string => `(
  EXISTS (
    SELECT 1 FROM task_phase tp_ps
    WHERE tp_ps.task_id = ${taskIdExpression}
      AND tp_ps.phase_id = ANY(${phaseIdsParam}::UUID[])
  )
  OR EXISTS (
    SELECT 1
    FROM tasks t_ps
    JOIN task_phase tp_ps2 ON tp_ps2.task_id = t_ps.parent_task_id
    WHERE t_ps.id = ${taskIdExpression}
      AND tp_ps2.phase_id = ANY(${phaseIdsParam}::UUID[])
  )
)`;

/**
 * SQL boolean: the task (`taskIdExpression`) is in a phase that team member `teamMemberIdExpression` sees
 * through phase-scoped access (assigned or granted; own phase or the parent task's phase). `projectIdExpression` is the task's project.
 */
export const buildTaskInAssignedPhasesSql = (
  taskIdExpression: string,
  projectIdExpression: string,
  teamMemberIdExpression: string
): string => `(
  EXISTS (
    SELECT 1 FROM task_phase tp_as
    WHERE tp_as.task_id = ${taskIdExpression}
      AND tp_as.phase_id IN (${buildScopedPhaseIdsSql(projectIdExpression, teamMemberIdExpression)})
  )
  OR EXISTS (
    SELECT 1
    FROM tasks t_as
    JOIN task_phase tp_as2 ON tp_as2.task_id = t_as.parent_task_id
    WHERE t_as.id = ${taskIdExpression}
      AND tp_as2.phase_id IN (${buildScopedPhaseIdsSql(projectIdExpression, teamMemberIdExpression)})
  )
)`;

/**
 * SQL boolean: at least one person has phase-only access to the project aliased `projectAlias`
 * (needs `team_id`). Used to decide whether a project-room broadcast must be filtered per viewer.
 */
export const buildProjectHasPhaseOnlyAssigneesSql = (projectAlias: string): string => `EXISTS (
  SELECT 1
  FROM team_members tm_hp
  JOIN roles r_hp ON r_hp.id = tm_hp.role_id
  WHERE tm_hp.team_id = ${projectAlias}.team_id
    AND tm_hp.id IN (
      SELECT ppa_hp.team_member_id
      FROM project_phase_assignees ppa_hp
      JOIN project_phases pp_hp ON pp_hp.id = ppa_hp.phase_id
      WHERE pp_hp.project_id = ${projectAlias}.id
      UNION
      SELECT pp_hp2.default_assignee_id
      FROM project_phases pp_hp2
      WHERE pp_hp2.project_id = ${projectAlias}.id
        AND pp_hp2.default_assignee_id IS NOT NULL
    )
    AND ${buildIsPhaseOnlyAssigneeSql(`${projectAlias}.id`, "tm_hp", "r_hp")}
)`;

export interface IPhaseOnlyAccess {
  teamMemberId: string;
  /**
   * Phases of the project the person sees: assigned to (never empty without an override) plus, with a
   * 'phases' access override, the granted phases (may then be empty: they see no task).
   */
  phaseIds: string[];
  /** The access override behind it, if any ('phases'). */
  overrideLevel?: AccessOverrideLevel | null;
}

export interface IPhaseOnlyRow {
  team_member_id: string;
  phase_ids: string[] | null;
  override_level?: string | null;
}

/**
 * The phase-only access the user has to a project, or null when they have none (they are a project
 * member, an Owner/Admin, a guest, inactive, outside the team, or not assigned to any of its phases).
 * Always read from the database: the result reflects the current assignments.
 */
export const resolvePhaseOnlyAccess = async (
  userId: string | null | undefined,
  projectId: string | null | undefined
): Promise<IPhaseOnlyAccess | null> => {
  if (!userId || !projectId) return null;

  const result = await db.query(
    `SELECT tm.id AS team_member_id,
            ARRAY(${buildScopedPhaseIdsSql("p.id", "tm.id")}) AS phase_ids,
            ${buildEffectiveOverrideLevelSql("p.id", "tm", "r")} AS override_level
     FROM projects p
     JOIN teams t ON t.id = p.team_id
     JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1::UUID
     LEFT JOIN roles r ON r.id = tm.role_id
     WHERE p.id = $2::UUID
       AND ${buildPhaseOnlyAccessConditionSql("$1::UUID")}
     LIMIT 1`,
    [userId, projectId]
  );

  return phaseOnlyAccessFromRow(result.rows[0] as IPhaseOnlyRow | undefined);
};

/**
 * SQL boolean: resolvePhaseOnlyAccess's condition for user `userIdExpression`. Expects the aliases
 * `p` (projects), `t` (its team), `tm` (the user's team_members row in it) and `r` (its role).
 */
export const buildPhaseOnlyAccessConditionSql = (userIdExpression: string): string => `(
  p.deleted_at IS NULL
  AND t.user_id <> ${userIdExpression}
  AND ${buildIsPhaseOnlyAssigneeSql("p.id", "tm", "r")}
)`;

/** resolvePhaseOnlyAccess's result from its row (pure). */
export const phaseOnlyAccessFromRow = (row: IPhaseOnlyRow | undefined): IPhaseOnlyAccess | null => {
  if (!row?.team_member_id) return null;
  const overrideLevel = toAccessOverrideLevel(row.override_level);
  if (overrideLevel === ACCESS_OVERRIDE_LEVELS.PHASES) {
    return { teamMemberId: row.team_member_id, phaseIds: row.phase_ids ?? [], overrideLevel };
  }
  if (overrideLevel || !row.phase_ids?.length) return null;
  return { teamMemberId: row.team_member_id, phaseIds: row.phase_ids };
};
