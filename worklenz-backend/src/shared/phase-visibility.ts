import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { getMyTeamMemberIds } from "./my-team-scope";
import { resolvePhaseOnlyAccess } from "./phase-only-access";
import { normalizeTeamRoleName, TEAM_ROLE_NAMES } from "./team-permissions";

/**
 * Phase visibility: a Member only sees the phases (sprints) in which they have tasks, and a Team
 * Lead only the phases in which they or their team have tasks.
 *
 * - "Has tasks" means a non-archived task in the phase that is assigned to the person (or, for a
 *   Team Lead, to anyone who reports to them, directly or indirectly), or whose subtask is.
 * - Owner and Admin always see every phase.
 * - The project's Project Manager (and guests, who have their own restrictions) are not limited,
 *   since a PM has to be able to manage every phase of the project.
 *
 * This is separate from the `restrict_tasks_to_assignee` project setting, which limits tasks, not
 * phases, and always applies for Members/Team Leads regardless of that setting.
 *
 * Phase-only access (phase-only-access.ts): someone who is not a project member but is assigned to
 * phases of the project sees exactly those phases (whether or not they have tasks in them).
 */

export type PhaseVisibility =
  | { restricted: false }
  /**
   * `memberIds`: the team members whose tasks decide which phases are shown.
   * `phaseIds`: phase-only access — exactly these phases are shown (memberIds is then empty).
   */
  | { restricted: true; memberIds: string[]; phaseIds?: string[] };

const UNRESTRICTED: PhaseVisibility = { restricted: false };

/**
 * SQL boolean: the phase has at least one task for one of the given team members.
 * `phaseIdExpression` is the phase id column (e.g. `pp.id`); `memberIdsParam` is the placeholder
 * (e.g. `$2`) bound to a UUID[] of team member ids.
 */
export const buildPhaseHasMemberTasksClause = (
  phaseIdExpression: string,
  memberIdsParam: string
): string => `EXISTS (
  SELECT 1
  FROM task_phase tp
  JOIN tasks t ON t.id = tp.task_id AND t.archived IS FALSE
  WHERE tp.phase_id = ${phaseIdExpression}
    AND (
      EXISTS (
        SELECT 1 FROM tasks_assignees ta
        WHERE ta.task_id = t.id
          AND ta.team_member_id = ANY(${memberIdsParam}::UUID[])
      )
      OR EXISTS (
        SELECT 1
        FROM tasks st
        JOIN tasks_assignees ta ON ta.task_id = st.id
        WHERE st.parent_task_id = t.id
          AND st.archived IS FALSE
          AND ta.team_member_id = ANY(${memberIdsParam}::UUID[])
      )
    )
)`;

export interface IPhaseVisibilityRow {
  team_member_id: string;
  role_name: string | null;
  is_exempt: boolean;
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
              OR EXISTS (
                SELECT 1
                FROM project_members pm
                       JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
                WHERE pm.project_id = p.id
                  AND pm.team_member_id = tm.id
                  AND pal.key IN ('PROJECT_MANAGER', 'GUEST')
              )
            ) AS is_exempt`;

/** Whether resolvePhaseVisibility needs the Team Lead's reports for this row (pure). */
export const phaseVisibilityNeedsReports = (row: IPhaseVisibilityRow | undefined): boolean =>
  !!row && !row.is_exempt && normalizeTeamRoleName(row.role_name) === TEAM_ROLE_NAMES.TEAM_LEAD;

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
  if (row.is_exempt) return UNRESTRICTED;

  if (phaseOnlyPhaseIds) return { restricted: true, memberIds: [], phaseIds: phaseOnlyPhaseIds };

  if (role === TEAM_ROLE_NAMES.TEAM_LEAD && user.team_id) {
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

  const role = normalizeTeamRoleName(row.role_name);
  if (role === TEAM_ROLE_NAMES.OWNER || role === TEAM_ROLE_NAMES.ADMIN || row.is_exempt) {
    return phaseVisibilityFromRow(user, row, null, []);
  }

  const phaseOnly = await resolvePhaseOnlyAccess(user.id, projectId);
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
    clause: `AND ${buildPhaseHasMemberTasksClause(phaseIdExpression, param)}`,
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
       AND ${buildPhaseHasMemberTasksClause("pp.id", "$2")}`,
    [phaseIds, visibility.memberIds]
  );
  return new Set(result.rows.map((row: { id: string }) => row.id));
};
