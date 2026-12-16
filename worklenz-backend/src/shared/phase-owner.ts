import db from "../config/db";
import { buildTaskNearestPhaseIdSql } from "./task-phase-lineage";

/**
 * Phase owner.
 *
 * Any number of a phase's assignees (`project_phase_assignees`) can be marked as owners of the phase
 * (`is_owner`). The flag lives on the assignee row, so an owner is always an assignee and removing them
 * from the phase clears the ownership. Setting an owner also makes the person a member of the project
 * (see TaskPhasesController.updateOwner).
 *
 * Ownership is a label: it grants no permission by itself. Other features read it through
 * getPhaseOwners / the SQL fragments below.
 */

export interface IPhaseOwner {
  phase_id: string;
  team_member_id: string;
  /** Null while the member has not accepted their invitation yet. */
  user_id: string | null;
  name: string | null;
  avatar_url: string | null;
}

/** Owner first, then by the time they were added to the phase (id as a stable tie-break). */
export const PHASE_ASSIGNEES_ORDER_SQL = "ppa.is_owner DESC, ppa.created_at ASC, ppa.team_member_id ASC";

/** SQL scalar: the team member id of the first owner of phase `phaseIdExpression` (earliest added), or NULL. */
export const buildPhaseOwnerIdSql = (phaseIdExpression: string): string => `(
  SELECT ppa_ow.team_member_id
  FROM project_phase_assignees ppa_ow
  WHERE ppa_ow.phase_id = ${phaseIdExpression}
    AND ppa_ow.is_owner IS TRUE
  ORDER BY ppa_ow.created_at ASC, ppa_ow.team_member_id ASC
  LIMIT 1
)`;

/** SQL scalar (UUID[]): the team member ids of every owner of phase `phaseIdExpression`, earliest added first. */
export const buildPhaseOwnerIdsSql = (phaseIdExpression: string): string => `COALESCE((
  SELECT ARRAY_AGG(ppa_ows.team_member_id ORDER BY ppa_ows.created_at ASC, ppa_ows.team_member_id ASC)
  FROM project_phase_assignees ppa_ows
  WHERE ppa_ows.phase_id = ${phaseIdExpression}
    AND ppa_ows.is_owner IS TRUE
), ARRAY[]::UUID[])`;

/**
 * SQL selecting the phase ids of task `taskIdExpression`: its own phase or, for a subtask without one,
 * its parent task's phase. Use inside `IN (...)`.
 */
export const buildTaskPhaseIdsSql = (taskIdExpression: string): string => `
  SELECT ${buildTaskNearestPhaseIdSql(taskIdExpression, "ow")} AS phase_id
`;

/** The owners of a phase (earliest added first), empty when the phase has none. Always read from the database. */
export const getPhaseOwners = async (phaseId: string | null | undefined): Promise<IPhaseOwner[]> => {
  if (!phaseId) return [];

  const result = await db.query(
    `SELECT ppa.phase_id,
            ppa.team_member_id,
            tm.user_id,
            tmiv.name,
            tmiv.avatar_url
     FROM project_phase_assignees ppa
            JOIN team_members tm ON tm.id = ppa.team_member_id
            LEFT JOIN team_member_info_view tmiv ON tmiv.team_member_id = ppa.team_member_id
     WHERE ppa.phase_id = $1::UUID
       AND ppa.is_owner IS TRUE
     ORDER BY ppa.created_at ASC, ppa.team_member_id ASC`,
    [phaseId]
  );

  return result.rows as IPhaseOwner[];
};

/** The first owner of a phase, or null when the phase has none. */
export const getPhaseOwner = async (phaseId: string | null | undefined): Promise<IPhaseOwner | null> =>
  (await getPhaseOwners(phaseId))[0] ?? null;

/** One person who owns one or more phases of a project (projects list "Phase owners" column). */
export interface IProjectPhaseOwner {
  team_member_id: string;
  name: string;
  avatar_url: string | null;
  /** Names of the phases they own, in the project's phase order. */
  phases: string[];
}

/**
 * SQL scalar (JSON array of IProjectPhaseOwner): the owners of the phases of project
 * `projectIdExpression`, one entry per person with the phases they own, in the project's phase order.
 * `[]` when the project has no phase owner or has phase assignees turned off
 * (`phaseAssigneesEnabledExpression`, the project's `phase_assignees_enabled`).
 *
 * One aggregated subquery per project row, for project lists: the caller's own filter decides which
 * projects are listed, so only owners of projects the viewer can already see are returned.
 */
export const buildProjectPhaseOwnersSql = (
  projectIdExpression: string,
  phaseAssigneesEnabledExpression: string
): string => `(
  SELECT COALESCE(
           JSON_AGG(
             JSON_BUILD_OBJECT(
               'team_member_id', po.team_member_id,
               'name', po.name,
               'avatar_url', po.avatar_url,
               'phases', po.phases
             )
             ORDER BY po.first_sort_index DESC NULLS LAST, po.name, po.team_member_id
           ),
           '[]'::JSON
         )
  FROM (
    SELECT ppa_po.team_member_id,
           COALESCE((SELECT tmiv_po.name
                     FROM team_member_info_view tmiv_po
                     WHERE tmiv_po.team_member_id = ppa_po.team_member_id
                     LIMIT 1), '') AS name,
           (SELECT tmiv_po2.avatar_url
            FROM team_member_info_view tmiv_po2
            WHERE tmiv_po2.team_member_id = ppa_po.team_member_id
            LIMIT 1) AS avatar_url,
           JSON_AGG(pp_po.name ORDER BY pp_po.sort_index DESC NULLS LAST, pp_po.name) AS phases,
           MAX(pp_po.sort_index) AS first_sort_index
    FROM project_phase_assignees ppa_po
           JOIN project_phases pp_po ON pp_po.id = ppa_po.phase_id
    WHERE pp_po.project_id = ${projectIdExpression}
      AND ppa_po.is_owner IS TRUE
      AND ${phaseAssigneesEnabledExpression} IS TRUE
    GROUP BY ppa_po.team_member_id
  ) po
)`;
