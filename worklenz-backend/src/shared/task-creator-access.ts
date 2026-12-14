/**
 * Per-member exception flag team_members.can_create_tasks (granted by Owner/Admin): the member holds
 * the project permission "Create tasks" in every project they are a project member of (and, when
 * phase-only, in the phases they are assigned to), whatever their role and the project's
 * "restrict task creation" setting. Guests never hold it.
 *
 * The project permission itself is resolved from the member row in project-role-permissions.ts and the
 * `is_task_creation_restricted` SQL function; the session flag below only lets the UI skip the
 * "restrict task creation" gate for the member.
 */

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { log_error } from "./utils";

/**
 * Sets the session flag from the member row of the user's current team. Runs on every deserialize,
 * so granting or revoking the flag applies to the member's next request. A lookup failure leaves the
 * flag off and never blocks authentication.
 */
export const enrichSessionWithTaskCreatorAccess = async (user: IPassportSession): Promise<void> => {
  user.can_create_tasks = false;
  if (!user.id || !user.team_id) return;

  try {
    const result = await db.query(
      `SELECT 1
       FROM team_members
       WHERE user_id = $1::UUID
         AND team_id = $2::UUID
         AND active = TRUE
         AND COALESCE(is_guest, FALSE) = FALSE
         AND can_create_tasks = TRUE
       LIMIT 1;`,
      [user.id, user.team_id]
    );
    user.can_create_tasks = result.rows.length > 0;
  } catch (error) {
    log_error(error);
  }
};
