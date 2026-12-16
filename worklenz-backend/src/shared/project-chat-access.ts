import db from "../config/db";
import { ACCESS_OVERRIDE_LEVELS, resolveUserOverrideLevel } from "./project-access-overrides";
import { PROJECT_ROLE_PERMISSIONS } from "./organization-permissions";
import { getProjectRolePermissionsForPairs, userProjectKey } from "./project-role-permissions";

/**
 * Who takes part in a project's chat (Updates tab / Inbox conversation).
 *
 * A participant can read and write the chat, is listed in the "@" mention list and gets live updates:
 *  - every project member,
 *  - every Owner and Admin of the team (they reach every project anyway),
 *  - every Team Lead who manages (directly or through the reporting hierarchy, see the
 *    team_lead_managed_members view) a project member. The chat is all this grants a Team Lead:
 *    the rest of the project still needs project membership (project-role-permissions.ts).
 *
 * An access override of 'none' set by an Owner/Admin on a person (project-access-overrides.ts) keeps
 * that person out of the chat like it keeps them out of the project. So does a role without the
 * "View project" permission, except for a managing Team Lead (verify-project-chat-access.ts).
 */

/** SQL boolean: the team member `teamMemberIdExpr` is a Team Lead of someone who is a member of `projectIdExpr`. */
export const buildManagesProjectMemberSql = (teamMemberIdExpr: string, projectIdExpr: string): string => `EXISTS (
  SELECT 1
  FROM team_lead_managed_members tlmm
  INNER JOIN project_members pm_managed ON pm_managed.team_member_id = tlmm.managed_member_id
  WHERE tlmm.manager_id = ${teamMemberIdExpr}
    AND pm_managed.project_id = ${projectIdExpr}
)`;

/**
 * Whether the user is a Team Lead of a project member, without being a member themselves: the one kind of
 * chat participant that the regular project access check lets out.
 */
export async function isManagingTeamLeadOfProject(
  userId: string | null | undefined,
  teamId: string | null | undefined,
  projectId: string | null | undefined
): Promise<boolean> {
  if (!userId || !teamId || !projectId) return false;

  const result = await db.query(
    `SELECT 1
     FROM projects p
     INNER JOIN team_members tm ON tm.team_id = p.team_id
     WHERE p.id = $3
       AND p.team_id = $2
       AND p.deleted_at IS NULL
       AND tm.user_id = $1
       AND tm.active = TRUE
       AND ${buildManagesProjectMemberSql("tm.id", "p.id")}
     LIMIT 1`,
    [userId, teamId, projectId]
  );
  if (!result.rowCount) return false;

  return (await resolveUserOverrideLevel(userId, projectId)) !== ACCESS_OVERRIDE_LEVELS.NONE;
}

export interface IProjectChatParticipant {
  /** users.id */
  id: string;
  team_member_id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  socket_id: string | null;
  role_name: string | null;
  is_project_member: boolean;
  is_managing_team_lead: boolean;
  /** Gets an in-app notification for every message (project members and managing Team Leads). */
  receives_all_messages: boolean;
}

/** The participants of a project's chat. */
export async function getProjectChatParticipants(projectId: string): Promise<IProjectChatParticipant[]> {
  const result = await db.query(
    `SELECT p.team_id,
            tm.user_id AS id,
            tm.id AS team_member_id,
            info.name,
            info.email,
            info.avatar_url,
            u.socket_id,
            r.name AS role_name,
            flags.is_project_member,
            flags.is_managing_team_lead,
            (flags.is_project_member OR flags.is_managing_team_lead) AS receives_all_messages
     FROM projects p
     INNER JOIN team_members tm ON tm.team_id = p.team_id AND tm.active = TRUE AND tm.user_id IS NOT NULL
     INNER JOIN users u ON u.id = tm.user_id AND u.is_deleted IS NOT TRUE
     INNER JOIN roles r ON r.id = tm.role_id
     LEFT JOIN team_member_info_view info ON info.team_member_id = tm.id
     CROSS JOIN LATERAL (
       SELECT EXISTS(SELECT 1 FROM project_members pm
                     WHERE pm.project_id = p.id AND pm.team_member_id = tm.id) AS is_project_member,
              ${buildManagesProjectMemberSql("tm.id", "p.id")} AS is_managing_team_lead
     ) flags
     WHERE p.id = $1
       AND (flags.is_project_member
            OR flags.is_managing_team_lead
            OR r.owner IS TRUE
            OR r.admin_role IS TRUE)
       AND NOT EXISTS(SELECT 1
                      FROM project_access_overrides pao
                      WHERE pao.project_id = p.id
                        AND pao.team_member_id = tm.id
                        AND pao.level = 'none'
                        AND r.owner IS NOT TRUE
                        AND r.admin_role IS NOT TRUE)
     ORDER BY info.name`,
    [projectId]
  );
  const rows = result.rows as Array<IProjectChatParticipant & { team_id: string }>;
  if (!rows.length) return [];

  const granted = await getProjectRolePermissionsForPairs(
    rows[0].team_id,
    rows.map(row => ({ userId: row.id, projectId })),
    [PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT]
  );
  return rows
    .filter(row => row.is_managing_team_lead || granted.get(userProjectKey(row.id, projectId))?.length)
    .map(({ team_id: _teamId, ...participant }) => participant);
}

/** Users taking part in the chat of the project that owns the comment (live updates). */
export async function getCommentChatUserIds(commentId: string): Promise<string[]> {
  const projectResult = await db.query(`SELECT project_id FROM project_comments WHERE id = $1`, [commentId]);
  const projectId = projectResult.rows[0]?.project_id as string | undefined;
  if (!projectId) return [];

  const participants = await getProjectChatParticipants(projectId);
  return [...new Set(participants.map(participant => participant.id))];
}
