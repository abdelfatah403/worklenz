import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { getMyTeamMemberIds } from "./my-team-scope";
import { buildAssignedPhaseIdsSql, resolvePhaseOnlyAccess } from "./phase-only-access";
import {
  ACCESS_OVERRIDE_LEVELS,
  buildEffectiveOverrideLevelSql,
  buildGrantedTaskIdsSql,
  buildIsProjectAssigneeSql,
  toAccessOverrideLevel,
} from "./project-access-overrides";
import { normalizeTeamRoleName, TEAM_ROLE_NAMES } from "./team-permissions";

/**
 * Phase visibility: a Member only sees the phases (sprints) in which they have tasks, and a Team
 * Lead only the phases in which they or their team have tasks.
 *
 * - "Has tasks" means a non-archived task in the phase that is assigned to the person (or, for a
 *   Team Lead, to anyone who reports to them, directly or indirectly), or whose subtask (at any depth) is.
 * - A phase the person is an assignee of (phase assignees enabled) is always shown.
 * - A Team Lead who is an assignee of one or more phases sees ONLY those phases (not the other phases
 *   in which they or their team happen to have tasks). A Team Lead assigned to no phase keeps the
 *   task-based rule above.
 * - Owner and Admin always see every phase.
 * - The project's Project Manager (and guests, who have their own restrictions) are not limited,
 *   since a PM has to be able to manage every phase of the project.
 * - With `restrict_tasks_to_assignee` ON, anyone assigned to the project itself (a project member not
 *   added only by a task assignment, Team Leads included) sees every phase, as they see every task.
 *
 * Outside the project assignee rule above this is separate from the `restrict_tasks_to_assignee`
 * project setting, which limits tasks, not phases, and applies for Members/Team Leads regardless of
 * that setting.
 *
 * Phase-only access (phase-only-access.ts): someone who is not a project member but is assigned to
 * phases of the project sees exactly those phases (whether or not they have tasks in them).
 *
 * Access overrides (project-access-overrides.ts; never for Owner/Admin) come first, guests and Project
 * Managers included: 'whole_project' shows every phase (a Team Lead included), 'phases' exactly the
 * granted phases plus the phases they are an assignee of, 'tasks' the phases holding the tasks they see
 * (assigned or granted), and 'none' nothing.
 */

export type PhaseVisibility =
  | { restricted: false }
  /**
   * `memberIds`: the team members whose tasks decide which phases are shown.
   * `phaseIds`: phase-only access — exactly these phases are shown (memberIds is then empty).
   * `includeGrants`: a 'tasks' access override — phases holding tasks granted to `memberIds` count too.
   */
  | { restricted: true; memberIds: string[]; phaseIds?: string[]; includeGrants?: boolean };

const UNRESTRICTED: PhaseVisibility = { restricted: false };

/**
 * SQL boolean: the phase has at least one task for one of the given team members.
 * `phaseIdExpression` is the phase id column (e.g. `pp.id`); `memberIdsParam` is the placeholder
 * (e.g. `$2`) bound to a UUID[] of team member ids.
 */
export const buildPhaseHasMemberTasksClause = (
  phaseIdExpression: string,
  memberIdsParam: string,
  includeGrants = false
): string => `(${includeGrants ? "" : `${buildPhaseAssignedToRequesterClause(phaseIdExpression, memberIdsParam)}
  OR `}EXISTS (
  SELECT 1
  FROM task_phase tp
  JOIN tasks t ON t.id = tp.task_id AND t.archived IS FALSE
  WHERE tp.phase_id = ${phaseIdExpression}
    AND (
      ${includeGrants ? `t.id IN (${buildGrantedTaskIdsSql(`ANY(${memberIdsParam}::UUID[])`)})
      OR ` : ""}EXISTS (
        SELECT 1 FROM tasks_assignees ta
        WHERE ta.task_id = t.id
          AND ta.team_member_id = ANY(${memberIdsParam}::UUID[])
      )
      OR EXISTS (
        WITH RECURSIVE descendants(id) AS (
          SELECT st.id
          FROM tasks st
          WHERE st.parent_task_id = t.id
            AND st.archived IS FALSE
          UNION
          SELECT child.id
          FROM tasks child
          JOIN descendants d ON child.parent_task_id = d.id
          WHERE child.archived IS FALSE
        )
        SELECT 1
        FROM descendants d2
        JOIN tasks_assignees ta ON ta.task_id = d2.id
        WHERE ta.team_member_id = ANY(${memberIdsParam}::UUID[])
      )
    )
))`;

/**
 * SQL boolean: the requester (the first id of `memberIdsParam`, always their own team member id in a
 * member-based PhaseVisibility) is an assignee of the phase, in a project with phase assignees turned on.
 * A phase assignee always sees that phase (not for a 'tasks' access override, which stays limited to
 * their own and granted tasks).
 */
const buildPhaseAssignedToRequesterClause = (phaseIdExpression: string, memberIdsParam: string): string => {
  const me = `(${memberIdsParam}::UUID[])[1]`;
  return `EXISTS (
  SELECT 1
  FROM project_phases pp_me
  JOIN projects p_me ON p_me.id = pp_me.project_id
  WHERE pp_me.id = ${phaseIdExpression}
    AND p_me.phase_assignees_enabled IS TRUE
    AND (
      pp_me.default_assignee_id = ${me}
      OR EXISTS (
        SELECT 1 FROM project_phase_assignees ppa_me
        WHERE ppa_me.phase_id = pp_me.id
          AND ppa_me.team_member_id = ${me}
      )
    )
)`;
};

export interface IPhaseVisibilityRow {
  team_member_id: string;
  role_name: string | null;
  is_exempt: boolean;
  /** Effective access override level (project-access-overrides.ts), null = automatic. */
  override_level?: string | null;
  /** Phases of the project the member is an assignee of (empty when phase assignees are off). */
  assigned_phase_ids?: string[] | null;
}

/**
 * The columns resolvePhaseVisibility reads. Expects the aliases `p` (projects), `tm` (the user's
 * active team_members row in the project's team) and `r` (its role). Shared with bulk readers.
 */
export const buildPhaseVisibilityColumnsSql = (): string => `
            tm.id AS team_member_id,
            r.name AS role_name,
            (
              COALESCE(tm.is_guest, FALSE) = TRUE
              OR (
                COALESCE(p.restrict_tasks_to_assignee, FALSE) = TRUE
                AND ${buildIsProjectAssigneeSql("p.id", "tm.id")}
              )
              OR EXISTS (
                SELECT 1
                FROM project_members pm
                       JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
                WHERE pm.project_id = p.id
                  AND pm.team_member_id = tm.id
                  AND pal.key IN ('PROJECT_MANAGER', 'GUEST')
              )
            ) AS is_exempt,
            ${buildEffectiveOverrideLevelSql("p.id", "tm", "r")} AS override_level,
            ARRAY(${buildAssignedPhaseIdsSql("p.id", "tm.id")}) AS assigned_phase_ids`;

/** Whether resolvePhaseVisibility needs the Team Lead's reports for this row (pure). */
export const phaseVisibilityNeedsReports = (row: IPhaseVisibilityRow | undefined): boolean =>
  !!row && !row.is_exempt && !toAccessOverrideLevel(row.override_level) &&
  normalizeTeamRoleName(row.role_name) === TEAM_ROLE_NAMES.TEAM_LEAD;

/** Whether resolvePhaseVisibility needs the phase-scoped phases (resolvePhaseOnlyAccess) for this row. */
export const phaseVisibilityNeedsPhaseOnly = (row: IPhaseVisibilityRow | undefined): boolean => {
  if (!row) return false;
  const role = normalizeTeamRoleName(row.role_name);
  if (role === TEAM_ROLE_NAMES.OWNER || role === TEAM_ROLE_NAMES.ADMIN) return false;
  const override = toAccessOverrideLevel(row.override_level);
  if (override) return override === ACCESS_OVERRIDE_LEVELS.PHASES;
  return !row.is_exempt;
};

/**
 * Phase visibility from the row of buildPhaseVisibilityColumnsSql, the phase-only phases (null when
 * none) and, for a Team Lead, the members reporting to them (pure; same rules as
 * resolvePhaseVisibility).
 */
export const phaseVisibilityFromRow = (
  user: IPassportSession | undefined,
  row: IPhaseVisibilityRow | undefined,
  phaseOnlyPhaseIds: string[] | null,
  teamLeadReports: string[]
): PhaseVisibility => {
  if (!user?.id) return UNRESTRICTED;
  if (user.owner) return UNRESTRICTED;
  // Not a member of the project's team: they should not be here at all, so show them nothing.
  if (!row) return { restricted: true, memberIds: [] };

  const role = normalizeTeamRoleName(row.role_name);
  if (role === TEAM_ROLE_NAMES.OWNER || role === TEAM_ROLE_NAMES.ADMIN) return UNRESTRICTED;

  // Access override set by an Owner/Admin: decides before the PM / guest exemption and the role.
  const override = toAccessOverrideLevel(row.override_level);
  if (override === ACCESS_OVERRIDE_LEVELS.NONE) return { restricted: true, memberIds: [], phaseIds: [] };
  if (override === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT) return UNRESTRICTED;
  if (override === ACCESS_OVERRIDE_LEVELS.PHASES) {
    return { restricted: true, memberIds: [], phaseIds: phaseOnlyPhaseIds ?? [] };
  }
  if (override === ACCESS_OVERRIDE_LEVELS.TASKS) {
    return { restricted: true, memberIds: [row.team_member_id], includeGrants: true };
  }

  if (row.is_exempt) return UNRESTRICTED;

  if (phaseOnlyPhaseIds) return { restricted: true, memberIds: [], phaseIds: phaseOnlyPhaseIds };

  if (role === TEAM_ROLE_NAMES.TEAM_LEAD && user.team_id) {
    // A Team Lead assigned to phases sees exactly those phases.
    const assignedPhaseIds = row.assigned_phase_ids ?? [];
    if (assignedPhaseIds.length > 0) return { restricted: true, memberIds: [], phaseIds: assignedPhaseIds };
    return { restricted: true, memberIds: [row.team_member_id, ...teamLeadReports] };
  }

  return { restricted: true, memberIds: [row.team_member_id] };
};

export const resolvePhaseVisibility = async (
  user: IPassportSession | undefined,
  projectId: string | null | undefined
): Promise<PhaseVisibility> => {
  if (!user?.id || !projectId) return UNRESTRICTED;
  if (user.owner) return UNRESTRICTED;

  const result = await db.query(
    `SELECT ${buildPhaseVisibilityColumnsSql()}
     FROM projects p
            JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1::UUID
            LEFT JOIN roles r ON r.id = tm.role_id
     WHERE p.id = $2::UUID
       AND tm.active = TRUE
     LIMIT 1`,
    [user.id, projectId]
  );

  const row = result.rows[0] as IPhaseVisibilityRow | undefined;
  if (!row) return phaseVisibilityFromRow(user, row, null, []);

  if (!phaseVisibilityNeedsPhaseOnly(row) && !phaseVisibilityNeedsReports(row)) {
    return phaseVisibilityFromRow(user, row, null, []);
  }

  const phaseOnly = phaseVisibilityNeedsPhaseOnly(row) ? await resolvePhaseOnlyAccess(user.id, projectId) : null;
  const reports =
    !phaseOnly && phaseVisibilityNeedsReports(row) && user.team_id
      ? await getMyTeamMemberIds(row.team_member_id, user.team_id)
      : [];
  return phaseVisibilityFromRow(user, row, phaseOnly ? phaseOnly.phaseIds : null, reports);
};

/**
 * The subset of `phaseIds` the requester may see. Everything is returned when the requester is
 * not restricted.
 */
/**
 * SQL fragment (starting with `AND`) that limits `phaseIdExpression` to the visible phases, bound to
 * `param` (e.g. `$2`), plus the value to bind. Empty clause when unrestricted.
 */
export const buildPhaseVisibilityFilter = (
  visibility: PhaseVisibility,
  phaseIdExpression: string,
  param: string
): { clause: string; value: string[] | null } => {
  if (!visibility.restricted) return { clause: "", value: null };
  if (visibility.phaseIds) {
    return { clause: `AND ${phaseIdExpression} = ANY(${param}::UUID[])`, value: visibility.phaseIds };
  }
  return {
    clause: `AND ${buildPhaseHasMemberTasksClause(phaseIdExpression, param, visibility.includeGrants === true)}`,
    value: visibility.memberIds,
  };
};

export const getVisiblePhaseIds = async (
  visibility: PhaseVisibility,
  phaseIds: string[]
): Promise<Set<string>> => {
  if (!visibility.restricted) return new Set(phaseIds);
  if (visibility.phaseIds) {
    const allowed = new Set(visibility.phaseIds);
    return new Set(phaseIds.filter((id) => allowed.has(id)));
  }
  if (visibility.memberIds.length === 0 || phaseIds.length === 0) return new Set();

  const result = await db.query(
    `SELECT pp.id
     FROM project_phases pp
     WHERE pp.id = ANY($1::UUID[])
       AND ${buildPhaseHasMemberTasksClause("pp.id", "$2", visibility.includeGrants === true)}`,
    [phaseIds, visibility.memberIds]
  );
  return new Set(result.rows.map((row: { id: string }) => row.id));
};
