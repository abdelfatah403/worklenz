import { PoolClient } from "pg";

import db from "../config/db";
import { log_error } from "../shared/utils";

/**
 * Assigning Team Leads to projects (many to many).
 *
 * A Team Lead only reaches the projects they are assigned to, and "assigned" means they are a member of the
 * project (a project_members row), the same relation every access check, list and report already uses. A
 * project can have any number of Team Leads and a Team Lead can be assigned to any number of projects.
 * Adding and removing goes through the same SQL functions as the project Members tab, so notifications and
 * allocation cleanup behave the same.
 */

export interface IAssignableTeamLead {
  id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  assigned: boolean;
}

export interface IAssignableProject {
  id: string;
  name: string;
  color_code: string | null;
  assigned: boolean;
}

export type AssignmentOutcome = "ok" | "not_found" | "invalid";

const TEAM_LEAD_ROLE_NAME = "Team Lead";

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      log_error(rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

const uniqueIds = (ids: unknown): string[] | null => {
  if (!Array.isArray(ids)) return null;
  if (ids.some(id => typeof id !== "string" || !id)) return null;
  return [...new Set(ids as string[])];
};

/** Every active Team Lead of the team, flagged with whether they are assigned to the project. */
export async function listProjectTeamLeads(projectId: string, teamId: string): Promise<IAssignableTeamLead[] | null> {
  const project = await db.query(
    `SELECT 1 FROM projects WHERE id = $1 AND team_id = $2 AND deleted_at IS NULL`,
    [projectId, teamId]
  );
  if (!project.rows.length) return null;

  const result = await db.query(
    `SELECT tm.id, u.name, u.email, u.avatar_url,
            EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = $1 AND pm.team_member_id = tm.id) AS assigned
       FROM team_members tm
       JOIN roles r ON r.id = tm.role_id
       JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = $2 AND tm.active = TRUE AND r.name = $3
      ORDER BY u.name`,
    [projectId, teamId, TEAM_LEAD_ROLE_NAME]
  );
  return result.rows;
}

/** Every project of the team, flagged with whether the Team Lead is assigned to it. */
export async function listTeamLeadProjects(teamMemberId: string, teamId: string): Promise<IAssignableProject[] | null> {
  const lead = await db.query(
    `SELECT 1 FROM team_members tm JOIN roles r ON r.id = tm.role_id
      WHERE tm.id = $1 AND tm.team_id = $2 AND r.name = $3`,
    [teamMemberId, teamId, TEAM_LEAD_ROLE_NAME]
  );
  if (!lead.rows.length) return null;

  const result = await db.query(
    `SELECT p.id, p.name, p.color_code,
            EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.team_member_id = $1) AS assigned
       FROM projects p
      WHERE p.team_id = $2 AND p.deleted_at IS NULL
      ORDER BY p.name`,
    [teamMemberId, teamId]
  );
  return result.rows;
}

interface IAssignmentChange {
  projectId: string;
  teamMemberId: string;
  add: boolean;
}

async function applyChanges(client: PoolClient, changes: IAssignmentChange[], teamId: string, actorUserId: string) {
  for (const change of changes) {
    if (change.add) {
      await client.query(`SELECT create_project_member($1::json) AS res`, [
        JSON.stringify({
          team_member_id: change.teamMemberId,
          team_id: teamId,
          project_id: change.projectId,
          user_id: actorUserId,
          access_level: "MEMBER",
        }),
      ]);
    } else {
      const member = await client.query(
        `SELECT id FROM project_members WHERE project_id = $1 AND team_member_id = $2`,
        [change.projectId, change.teamMemberId]
      );
      for (const row of member.rows) {
        await client.query(`SELECT remove_project_member($1, $2, $3) AS res`, [row.id, actorUserId, teamId]);
      }
    }
  }
}

/** Makes exactly these Team Leads the assigned Team Leads of the project. Members who are not Team Leads are untouched. */
export async function setProjectTeamLeads(
  projectId: string,
  teamId: string,
  actorUserId: string,
  teamMemberIds: unknown
): Promise<AssignmentOutcome> {
  const requested = uniqueIds(teamMemberIds);
  if (!requested) return "invalid";

  return inTransaction(async client => {
    const project = await client.query(
      `SELECT 1 FROM projects WHERE id = $1 AND team_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [projectId, teamId]
    );
    if (!project.rows.length) return "not_found" as AssignmentOutcome;

    const leads = await client.query(
      `SELECT tm.id,
              EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = $1 AND pm.team_member_id = tm.id) AS assigned
         FROM team_members tm JOIN roles r ON r.id = tm.role_id
        WHERE tm.team_id = $2 AND tm.active = TRUE AND r.name = $3`,
      [projectId, teamId, TEAM_LEAD_ROLE_NAME]
    );
    const known = new Map<string, boolean>(leads.rows.map(row => [row.id as string, row.assigned === true]));
    if (requested.some(id => !known.has(id))) return "invalid" as AssignmentOutcome;

    const wanted = new Set(requested);
    const changes: IAssignmentChange[] = [...known.entries()]
      .filter(([id, assigned]) => wanted.has(id) !== assigned)
      .map(([id]) => ({ projectId, teamMemberId: id, add: wanted.has(id) }));

    await applyChanges(client, changes, teamId, actorUserId);
    return "ok" as AssignmentOutcome;
  });
}

/** Makes exactly these projects the assigned projects of the Team Lead. */
export async function setTeamLeadProjects(
  teamMemberId: string,
  teamId: string,
  actorUserId: string,
  projectIds: unknown
): Promise<AssignmentOutcome> {
  const requested = uniqueIds(projectIds);
  if (!requested) return "invalid";

  return inTransaction(async client => {
    const lead = await client.query(
      `SELECT 1 FROM team_members tm JOIN roles r ON r.id = tm.role_id
        WHERE tm.id = $1 AND tm.team_id = $2 AND tm.active = TRUE AND r.name = $3
        FOR UPDATE OF tm`,
      [teamMemberId, teamId, TEAM_LEAD_ROLE_NAME]
    );
    if (!lead.rows.length) return "not_found" as AssignmentOutcome;

    const projects = await client.query(
      `SELECT p.id,
              EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.team_member_id = $1) AS assigned
         FROM projects p
        WHERE p.team_id = $2 AND p.deleted_at IS NULL`,
      [teamMemberId, teamId]
    );
    const known = new Map<string, boolean>(projects.rows.map(row => [row.id as string, row.assigned === true]));
    if (requested.some(id => !known.has(id))) return "invalid" as AssignmentOutcome;

    const wanted = new Set(requested);
    const changes: IAssignmentChange[] = [...known.entries()]
      .filter(([id, assigned]) => wanted.has(id) !== assigned)
      .map(([id]) => ({ projectId: id, teamMemberId, add: wanted.has(id) }));

    await applyChanges(client, changes, teamId, actorUserId);
    return "ok" as AssignmentOutcome;
  });
}
