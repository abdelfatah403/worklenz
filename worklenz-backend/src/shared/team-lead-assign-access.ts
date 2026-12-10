/**
 * Who may assign Team Leads to a project: Owner and Admin always, plus members holding the
 * per-member exception flag team_members.can_assign_project_team_leads (granted by Owner/Admin).
 */

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { hasTeamAdminPrivileges } from "./team-permissions";
import { log_error } from "./utils";

export const userCanAssignProjectTeamLeads = (
  user: IPassportSession | undefined | null
): boolean => {
  if (!user) return false;
  return hasTeamAdminPrivileges(user) || user.can_assign_project_team_leads === true;
};

/**
 * Sets the session flag from the member row of the user's current team. Runs on every
 * deserialize, so granting or revoking the flag applies to the member's next request.
 * Guests and deactivated members never hold it. A lookup failure leaves the flag off and
 * never blocks authentication.
 */
export const enrichSessionWithTeamLeadAssignAccess = async (
  user: IPassportSession
): Promise<void> => {
  if (hasTeamAdminPrivileges(user)) {
    user.can_assign_project_team_leads = true;
    return;
  }

  user.can_assign_project_team_leads = false;
  if (!user.id || !user.team_id) return;

  try {
    const result = await db.query(
      `SELECT 1
       FROM team_members
       WHERE user_id = $1::UUID
         AND team_id = $2::UUID
         AND active = TRUE
         AND COALESCE(is_guest, FALSE) = FALSE
         AND can_assign_project_team_leads = TRUE
       LIMIT 1;`,
      [user.id, user.team_id]
    );
    user.can_assign_project_team_leads = result.rows.length > 0;
  } catch (error) {
    log_error(error);
  }
};
