import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";

/**
 * "My Team" scoping for the Home > My Team page.
 *
 * A Team Lead only sees the people who report to them, directly or through other members (the same
 * `reports_to_member_id` hierarchy the Team Lead reports use). Owner, Admin and everyone else are not
 * restricted here: they keep seeing the whole team, as before.
 */

const TEAM_LEAD_ROLE_NAME = "Team Lead";

/** Same recursion depth limit as the `team_lead_managed_members` view. */
const MAX_HIERARCHY_DEPTH = 10;

const MY_TEAM_VIEWER_ROLE_NAMES = new Set(["Owner", "Admin", TEAM_LEAD_ROLE_NAME]);

/**
 * - `restricted: false` — sees the whole team (Owner / Admin).
 * - `leadMemberId: <id>` — a Team Lead, limited to their own reports.
 * - `leadMemberId: null` — has no My Team view at all (e.g. a Member): gets nothing.
 */
export type MyTeamScope =
  | { restricted: false }
  | { restricted: true; leadMemberId: string | null };

/** Condition for a user who must not see any My Team data. */
export const MY_TEAM_DENIED_CONDITION = " AND FALSE";

/**
 * SQL condition (to be appended after `team_id = $1`) limiting `team_members` rows to the Team Lead's
 * own team. `leadParam` is the positional placeholder (e.g. "$2") that holds the Team Lead's
 * team_member id; `$1` must be the team id, as in the team members listing query.
 *
 * The Team Lead is never part of their own team here.
 */
export const buildMyTeamCondition = (leadParam: string): string => `
  AND team_members.id <> ${leadParam}::UUID
  AND team_members.id IN (
    WITH RECURSIVE my_team(id, level) AS (
      SELECT tm.id, 1
      FROM team_members tm
      WHERE tm.reports_to_member_id = ${leadParam}::UUID
        AND tm.team_id = $1
      UNION
      SELECT tm.id, mt.level + 1
      FROM team_members tm
             JOIN my_team mt ON tm.reports_to_member_id = mt.id
      WHERE tm.team_id = $1
        AND mt.level < ${MAX_HIERARCHY_DEPTH}
    )
    SELECT id FROM my_team
  )`;

/**
 * Ids of everyone who reports to the given Team Lead, directly or through other members
 * (the Team Lead is not included). Same hierarchy and depth limit as `buildMyTeamCondition`.
 */
export const getMyTeamMemberIds = async (
  leadMemberId: string,
  teamId: string
): Promise<string[]> => {
  const result = await db.query(
    `WITH RECURSIVE my_team(id, level) AS (
       SELECT tm.id, 1
       FROM team_members tm
       WHERE tm.reports_to_member_id = $1::UUID
         AND tm.team_id = $2::UUID
       UNION
       SELECT tm.id, mt.level + 1
       FROM team_members tm
              JOIN my_team mt ON tm.reports_to_member_id = mt.id
       WHERE tm.team_id = $2::UUID
         AND mt.level < ${MAX_HIERARCHY_DEPTH}
     )
     SELECT id FROM my_team`,
    [leadMemberId, teamId]
  );
  return result.rows.map((row: { id: string }) => row.id);
};

/**
 * Decide whether the requesting user must be limited to their own team.
 * Owners are never restricted, whatever role row they sit on.
 */
export const resolveMyTeamScope = async (
  user: IPassportSession | undefined
): Promise<MyTeamScope> => {
  if (!user?.id || !user.team_id || user.owner) {
    return { restricted: false };
  }

  const result = await db.query(
    `SELECT tm.id, r.name AS role_name
     FROM team_members tm
            JOIN roles r ON r.id = tm.role_id
     WHERE tm.user_id = $1::UUID
       AND tm.team_id = $2::UUID
       AND tm.active = TRUE
     LIMIT 1`,
    [user.id, user.team_id]
  );

  const row = result.rows[0] as { id: string; role_name: string | null } | undefined;
  if (!row) {
    return { restricted: false };
  }

  if (row.role_name === TEAM_LEAD_ROLE_NAME) {
    return { restricted: true, leadMemberId: row.id };
  }

  // Owner / Admin keep the full view; anyone else (Members) has no My Team view.
  if (row.role_name && MY_TEAM_VIEWER_ROLE_NAMES.has(row.role_name)) {
    return { restricted: false };
  }

  return { restricted: true, leadMemberId: null };
};
