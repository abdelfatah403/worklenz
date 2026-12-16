import { PoolClient } from "pg";

interface IEnsureProjectMemberParams {
  projectId: string;
  teamId: string;
  teamMemberId: string;
  /** The person making the change (recorded as the one who added the member). */
  actorUserId?: string | null;
}

/**
 * Makes sure a team member is a member of the project, inside the caller's transaction.
 *
 * Used when someone is assigned to a phase or made a phase owner, so they show up in the project's
 * Members list (the same thing `create_task_assignee` does for a task assignment). A person who is
 * already a member is left untouched (their access level is never changed).
 *
 * A new row is a MEMBER flagged `added_via_task_assignment`, like a person added by a task
 * assignment: with "Show only assigned tasks to members" on they only see what they are assigned to
 * (their tasks and the tasks of their phases), not the whole project.
 *
 * @returns true when a new project member row was created
 */
export const ensureProjectMember = async (
  client: PoolClient,
  { projectId, teamId, teamMemberId, actorUserId }: IEnsureProjectMemberParams
): Promise<boolean> => {
  const existing = await client.query(
    `SELECT 1 FROM project_members WHERE project_id = $1 AND team_member_id = $2 LIMIT 1;`,
    [projectId, teamMemberId]
  );
  if (existing.rows.length) return false;

  const created = await client.query(`SELECT create_project_member($1::JSON) AS res;`, [
    JSON.stringify({
      team_member_id: teamMemberId,
      team_id: teamId,
      project_id: projectId,
      user_id: actorUserId,
      access_level: "MEMBER",
    }),
  ]);

  const projectMemberId = created.rows[0]?.res?.id as string | undefined;
  if (!projectMemberId) return false;

  await client.query(`UPDATE project_members SET added_via_task_assignment = TRUE WHERE id = $1;`, [
    projectMemberId,
  ]);
  return true;
};
