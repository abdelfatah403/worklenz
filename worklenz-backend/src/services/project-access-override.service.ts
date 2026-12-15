import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { AUDIT_EVENT_TYPE } from "../shared/audit-log-constants";
import {
  ACCESS_OVERRIDE_LEVELS,
  AccessOverrideLevel,
  isAccessOverrideLevel,
  toAccessOverrideLevel,
} from "../shared/project-access-overrides";
import { buildAssignedPhaseIdsSql } from "../shared/phase-only-access";
import { hasTeamAdminPrivileges } from "../shared/team-permissions";
import { buildActiveMemberRowsSql, buildMemberSession, IMemberSessionRow, isUuid } from "../shared/view-as";
import { actorFromSessionUser, logAuditEvent } from "./audit-log.service";
import { describeMemberProjectAccess, OverviewRole, toOverviewRole } from "./access-overview.service";
import { IProjectAccessClassification } from "../shared/access-overview";
import { buildTaskNearestPhaseIdSql } from "../shared/task-phase-lineage";

/**
 * Admin Center > Access Overview > Edit: read and change the access override of one person on one
 * project (shared/project-access-overrides.ts). Owner/Admin only (enforced by the route); every read
 * and write is limited to the admin's current team. Changes are written to the Audit Log and the
 * server log, with the access before and after.
 */

export const MAX_PHASE_GRANTS = 500;
export const MAX_TASK_GRANTS = 1000;
export const TASK_SEARCH_MAX_PAGE_SIZE = 50;
const ASSIGNED_TASKS_LIMIT = 100;

/** A validation or lookup failure with the HTTP status the controller should answer with. */
export class AccessOverrideError extends Error {
  constructor(public readonly status: 400 | 404, message: string) {
    super(message);
  }
}

export interface IOverrideTaskOption {
  id: string;
  task_key: string;
  name: string;
  parent_task_id: string | null;
  phase_id: string | null;
  phase_name: string | null;
  phase_color: string | null;
  status_name: string | null;
  status_color: string | null;
}

export interface IOverridePhaseOption {
  id: string;
  name: string;
  color_code: string | null;
  /** Granted by the current 'phases' override. */
  granted: boolean;
  /** The person is an assignee of this phase (they see it under a 'phases' override anyway). */
  assigned: boolean;
  /** The person is the owner of this phase (one of its assignees, marked as owner). */
  is_owner: boolean;
}

export interface IOverrideDetails {
  member: {
    team_member_id: string;
    user_id: string;
    name: string | null;
    email: string | null;
    avatar_url: string | null;
    role: OverviewRole;
    is_guest: boolean;
  };
  project: { id: string; name: string; key: string | null; color_code: string | null };
  is_project_member: boolean;
  /** What they see now (same classification as the Access Overview line). */
  current: {
    kind: IProjectAccessClassification["kind"];
    level: IProjectAccessClassification["level"];
    phase_ids: string[];
    phase_grouping_limited: boolean;
  };
  override: {
    level: AccessOverrideLevel;
    created_at: string;
    updated_at: string;
    updated_by_name: string | null;
  } | null;
  phase_assignees_enabled: boolean;
  phases: IOverridePhaseOption[];
  granted_tasks: IOverrideTaskOption[];
  assigned_tasks: IOverrideTaskOption[];
  assigned_task_count: number;
}

export interface IOverrideInput {
  level: AccessOverrideLevel;
  phaseIds: string[];
  taskIds: string[];
}

interface ITarget {
  row: IMemberSessionRow;
  session: IPassportSession;
  project: { id: string; name: string; key: string | null; color_code: string | null; phase_assignees_enabled: boolean };
  isProjectMember: boolean;
}

const TASK_OPTION_COLUMNS = `
  t.id,
  COALESCE(p.key, '') || '-' || t.task_no::TEXT AS task_key,
  t.name,
  t.parent_task_id,
  pp.id AS phase_id,
  pp.name AS phase_name,
  pp.color_code AS phase_color,
  ts.name AS status_name,
  stsc.color_code AS status_color`;

const TASK_OPTION_FROM = `
  FROM tasks t
         JOIN projects p ON p.id = t.project_id
         LEFT JOIN project_phases pp ON pp.id = ${buildTaskNearestPhaseIdSql("t.id", "ov")}
         LEFT JOIN task_statuses ts ON ts.id = t.status_id
         LEFT JOIN sys_task_status_categories stsc ON stsc.id = ts.category_id`;

/**
 * Loads the person (an active member of the admin's current team who is not an Owner/Admin) and the
 * project (of that team, not in the trash). 404 when either is outside the team, 400 for an admin.
 */
const loadTarget = async (actor: IPassportSession, teamMemberId: unknown, projectId: unknown): Promise<ITarget> => {
  if (!isUuid(teamMemberId)) throw new AccessOverrideError(400, "A valid team member id is required");
  if (!isUuid(projectId)) throw new AccessOverrideError(400, "A valid project id is required");
  const teamId = actor.team_id as string;

  const [memberResult, projectResult] = await Promise.all([
    db.query(buildActiveMemberRowsSql("AND tm.id = $2::UUID LIMIT 1"), [teamId, teamMemberId]),
    db.query(
      `SELECT id, name, key, color_code, COALESCE(phase_assignees_enabled, FALSE) AS phase_assignees_enabled
       FROM projects
       WHERE id = $1::UUID AND team_id = $2::UUID AND deleted_at IS NULL`,
      [projectId, teamId]
    ),
  ]);
  const row = memberResult.rows[0] as IMemberSessionRow | undefined;
  if (!row) throw new AccessOverrideError(404, "This person is not an active member of your team");
  const project = projectResult.rows[0] as ITarget["project"] | undefined;
  if (!project) throw new AccessOverrideError(404, "Project not found in your team");

  const session = buildMemberSession(actor, row);
  if (hasTeamAdminPrivileges(session)) {
    throw new AccessOverrideError(400, "Owners and Admins always have full access to every project");
  }

  const memberResult2 = await db.query(
    "SELECT 1 FROM project_members WHERE project_id = $1::UUID AND team_member_id = $2::UUID LIMIT 1",
    [projectId, teamMemberId]
  );
  return { row, session, project, isProjectMember: (memberResult2.rowCount ?? 0) > 0 };
};

const readOverride = async (projectId: string, teamMemberId: string) => {
  const result = await db.query(
    `SELECT pao.level, pao.created_at, pao.updated_at, u.name AS updated_by_name,
            ARRAY(SELECT phase_id FROM project_access_phase_grants g
                  WHERE g.project_id = pao.project_id AND g.team_member_id = pao.team_member_id) AS phase_ids,
            ARRAY(SELECT task_id FROM project_access_task_grants g
                  WHERE g.project_id = pao.project_id AND g.team_member_id = pao.team_member_id) AS task_ids
     FROM project_access_overrides pao
            LEFT JOIN users u ON u.id = pao.updated_by
     WHERE pao.project_id = $1::UUID AND pao.team_member_id = $2::UUID`,
    [projectId, teamMemberId]
  );
  const row = result.rows[0] as
    | { level: string; created_at: Date; updated_at: Date; updated_by_name: string | null; phase_ids: string[]; task_ids: string[] }
    | undefined;
  const level = toAccessOverrideLevel(row?.level);
  if (!row || !level) return null;
  return { ...row, level };
};

const readTaskOptions = async (where: string, params: unknown[], limit?: number): Promise<IOverrideTaskOption[]> => {
  const result = await db.query(
    `SELECT ${TASK_OPTION_COLUMNS} ${TASK_OPTION_FROM}
     WHERE ${where}
     ORDER BY t.parent_task_id NULLS FIRST, t.task_no ASC
     ${limit ? `LIMIT ${Number(limit)}` : ""}`,
    params
  );
  return result.rows as IOverrideTaskOption[];
};

/** GET: current access, override and grants of one person on one project. */
export const getOverrideDetails = async (
  actor: IPassportSession,
  teamMemberId: unknown,
  projectId: unknown
): Promise<IOverrideDetails> => {
  const target = await loadTarget(actor, teamMemberId, projectId);
  return buildDetails(target);
};

const buildDetails = async (target: ITarget): Promise<IOverrideDetails> => {
  const { row, session, project } = target;
  const [current, override, phasesResult, assignedCount] = await Promise.all([
    describeMemberProjectAccess(session, project.id),
    readOverride(project.id, row.team_member_id),
    db.query(
      `SELECT pp.id, pp.name, pp.color_code,
              (pp.id IN (${buildAssignedPhaseIdsSql("pp.project_id", "$2::UUID")})) AS assigned,
              EXISTS (
                SELECT 1 FROM project_phase_assignees ppa_ow
                WHERE ppa_ow.phase_id = pp.id
                  AND ppa_ow.team_member_id = $2::UUID
                  AND ppa_ow.is_owner IS TRUE
              ) AS is_owner
       FROM project_phases pp
       WHERE pp.project_id = $1::UUID
       ORDER BY COALESCE(pp.sort_index, 0), pp.created_at`,
      [project.id, row.team_member_id]
    ),
    db.query(
      `SELECT COUNT(*)::INT AS total
       FROM tasks t JOIN tasks_assignees ta ON ta.task_id = t.id
       WHERE t.project_id = $1::UUID AND ta.team_member_id = $2::UUID
         AND t.deleted_at IS NULL AND t.archived IS FALSE`,
      [project.id, row.team_member_id]
    ),
  ]);

  const grantedPhases = new Set(override?.level === ACCESS_OVERRIDE_LEVELS.PHASES ? override.phase_ids : []);
  const grantedTaskIds = override?.level === ACCESS_OVERRIDE_LEVELS.TASKS ? override.task_ids : [];
  const [grantedTasks, assignedTasks] = await Promise.all([
    grantedTaskIds.length
      ? readTaskOptions("t.id = ANY($1::UUID[]) AND t.deleted_at IS NULL", [grantedTaskIds])
      : Promise.resolve([]),
    readTaskOptions(
      `t.project_id = $1::UUID AND t.deleted_at IS NULL AND t.archived IS FALSE
       AND EXISTS (SELECT 1 FROM tasks_assignees ta WHERE ta.task_id = t.id AND ta.team_member_id = $2::UUID)`,
      [project.id, row.team_member_id],
      ASSIGNED_TASKS_LIMIT
    ),
  ]);

  return {
    member: {
      team_member_id: row.team_member_id,
      user_id: row.user_id,
      name: row.name,
      email: row.email,
      avatar_url: row.avatar_url,
      role: toOverviewRole(session),
      is_guest: session.is_guest === true,
    },
    project: { id: project.id, name: project.name, key: project.key, color_code: project.color_code },
    is_project_member: target.isProjectMember,
    current: {
      kind: current.kind,
      level: current.level,
      phase_ids: current.phaseIds,
      phase_grouping_limited: current.phaseGroupingLimited,
    },
    override: override
      ? {
        level: override.level,
        created_at: new Date(override.created_at).toISOString(),
        updated_at: new Date(override.updated_at).toISOString(),
        updated_by_name: override.updated_by_name,
      }
      : null,
    phase_assignees_enabled: project.phase_assignees_enabled === true,
    phases: (phasesResult.rows as Array<{ id: string; name: string; color_code: string | null; assigned: boolean; is_owner: boolean }>).map(
      (phase) => ({
        ...phase,
        assigned: phase.assigned === true,
        // Only an assignee the person sees as such (phase assignees on) is shown as its owner.
        is_owner: phase.assigned === true && phase.is_owner === true,
        granted: grantedPhases.has(phase.id),
      })
    ),
    granted_tasks: grantedTasks,
    assigned_tasks: assignedTasks,
    assigned_task_count: Number(assignedCount.rows[0]?.total ?? 0),
  };
};

const uniqueUuids = (value: unknown, field: string, max: number): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new AccessOverrideError(400, `${field} must be a list of ids`);
  if (!value.every(isUuid)) throw new AccessOverrideError(400, `${field} must only contain valid ids`);
  const ids = [...new Set(value as string[])];
  if (ids.length > max) throw new AccessOverrideError(400, `${field} can hold at most ${max} ids`);
  return ids;
};

/** Validates a PUT body (pure, except for the database checks done in setOverride). */
export const parseOverrideInput = (body: unknown): IOverrideInput => {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!isAccessOverrideLevel(input.level)) {
    throw new AccessOverrideError(400, "level must be one of whole_project, phases, tasks or none");
  }
  const phaseIds = uniqueUuids(input.phase_ids, "phase_ids", MAX_PHASE_GRANTS);
  const taskIds = uniqueUuids(input.task_ids, "task_ids", MAX_TASK_GRANTS);
  return {
    level: input.level,
    phaseIds: input.level === ACCESS_OVERRIDE_LEVELS.PHASES ? phaseIds : [],
    taskIds: input.level === ACCESS_OVERRIDE_LEVELS.TASKS ? taskIds : [],
  };
};

const LEVEL_LABELS: Record<AccessOverrideLevel, string> = {
  whole_project: "Whole project",
  phases: "Phases",
  tasks: "Tasks",
  none: "No access",
};

const describeOverride = async (
  override: { level: AccessOverrideLevel; phase_ids: string[]; task_ids: string[] } | null
): Promise<string> => {
  if (!override) return "Automatic (from membership)";
  if (override.level === ACCESS_OVERRIDE_LEVELS.PHASES) {
    const result = override.phase_ids.length
      ? await db.query("SELECT name FROM project_phases WHERE id = ANY($1::UUID[]) ORDER BY sort_index", [override.phase_ids])
      : { rows: [] };
    const names = (result.rows as Array<{ name: string }>).map((phase) => phase.name);
    return names.length ? `Phases: ${names.join(", ")}` : "Phases (only the phases they are assignee of)";
  }
  if (override.level === ACCESS_OVERRIDE_LEVELS.TASKS) {
    return `Tasks: ${override.task_ids.length} selected + their assigned tasks`;
  }
  return LEVEL_LABELS[override.level];
};

const recordChange = async (
  actor: IPassportSession,
  target: ITarget,
  before: Awaited<ReturnType<typeof readOverride>>,
  after: Awaited<ReturnType<typeof readOverride>>
): Promise<void> => {
  const [oldValue, newValue] = await Promise.all([describeOverride(before), describeOverride(after)]);
  const person = target.row.name || target.row.email || target.row.team_member_id;
  const description = `Access of ${person} to project ${target.project.name} changed from ${oldValue} to ${newValue}`;

  // eslint-disable-next-line no-console
  console.info(
    "[ACCESS_OVERRIDE]",
    JSON.stringify({
      actorUserId: actor.id,
      teamId: actor.team_id,
      teamMemberId: target.row.team_member_id,
      projectId: target.project.id,
      before: before ? { level: before.level, phases: before.phase_ids.length, tasks: before.task_ids.length } : null,
      after: after ? { level: after.level, phases: after.phase_ids.length, tasks: after.task_ids.length } : null,
      at: new Date().toISOString(),
    })
  );

  if (!actor.organization_id) return;
  logAuditEvent({
    organizationId: actor.organization_id,
    teamId: actor.team_id || null,
    actor: actorFromSessionUser(actor),
    eventType: AUDIT_EVENT_TYPE.PROJECT_ACCESS_CHANGED.id,
    description,
    oldValue,
    newValue,
  });
};

/** PUT: sets the override (and its grants) of one person on one project. Returns the new details. */
export const setOverride = async (
  actor: IPassportSession,
  teamMemberId: unknown,
  projectId: unknown,
  body: unknown
): Promise<IOverrideDetails> => {
  const input = parseOverrideInput(body);
  const target = await loadTarget(actor, teamMemberId, projectId);
  const tmId = target.row.team_member_id;
  const pId = target.project.id;

  if (target.session.is_guest && !target.isProjectMember && input.level !== ACCESS_OVERRIDE_LEVELS.NONE) {
    throw new AccessOverrideError(
      400,
      "A guest can only be limited on a project they are a member of: an override never gives a guest more than their guest rights"
    );
  }

  if (input.phaseIds.length) {
    const result = await db.query(
      "SELECT COUNT(*)::INT AS total FROM project_phases WHERE project_id = $1::UUID AND id = ANY($2::UUID[])",
      [pId, input.phaseIds]
    );
    if (Number(result.rows[0]?.total ?? 0) !== input.phaseIds.length) {
      throw new AccessOverrideError(400, "Some of the phases do not belong to this project");
    }
  }
  if (input.level === ACCESS_OVERRIDE_LEVELS.PHASES && !input.phaseIds.length) {
    const result = await db.query(`SELECT EXISTS (${buildAssignedPhaseIdsSql("$1::UUID", "$2::UUID")}) AS has_phase`, [pId, tmId]);
    if (result.rows[0]?.has_phase !== true) {
      throw new AccessOverrideError(400, "Choose at least one phase");
    }
  }
  if (input.taskIds.length) {
    const result = await db.query(
      "SELECT COUNT(*)::INT AS total FROM tasks WHERE project_id = $1::UUID AND id = ANY($2::UUID[]) AND deleted_at IS NULL",
      [pId, input.taskIds]
    );
    if (Number(result.rows[0]?.total ?? 0) !== input.taskIds.length) {
      throw new AccessOverrideError(400, "Some of the tasks do not belong to this project");
    }
  }

  const before = await readOverride(pId, tmId);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO project_access_overrides (project_id, team_member_id, level, created_by, updated_by)
       VALUES ($1::UUID, $2::UUID, $3, $4::UUID, $4::UUID)
       ON CONFLICT (project_id, team_member_id)
         DO UPDATE SET level = EXCLUDED.level, updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`,
      [pId, tmId, input.level, actor.id]
    );
    await client.query(
      "DELETE FROM project_access_phase_grants WHERE project_id = $1::UUID AND team_member_id = $2::UUID",
      [pId, tmId]
    );
    await client.query(
      "DELETE FROM project_access_task_grants WHERE project_id = $1::UUID AND team_member_id = $2::UUID",
      [pId, tmId]
    );
    if (input.phaseIds.length) {
      await client.query(
        `INSERT INTO project_access_phase_grants (project_id, team_member_id, phase_id)
         SELECT $1::UUID, $2::UUID, UNNEST($3::UUID[])`,
        [pId, tmId, input.phaseIds]
      );
    }
    if (input.taskIds.length) {
      await client.query(
        `INSERT INTO project_access_task_grants (project_id, team_member_id, task_id)
         SELECT $1::UUID, $2::UUID, UNNEST($3::UUID[])`,
        [pId, tmId, input.taskIds]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  const after = await readOverride(pId, tmId);
  await recordChange(actor, target, before, after);
  return buildDetails(target);
};

/** DELETE: back to Automatic (the grants go with the override). Idempotent. */
export const deleteOverride = async (
  actor: IPassportSession,
  teamMemberId: unknown,
  projectId: unknown
): Promise<IOverrideDetails> => {
  const target = await loadTarget(actor, teamMemberId, projectId);
  const before = await readOverride(target.project.id, target.row.team_member_id);
  if (before) {
    await db.query(
      "DELETE FROM project_access_overrides WHERE project_id = $1::UUID AND team_member_id = $2::UUID",
      [target.project.id, target.row.team_member_id]
    );
    await recordChange(actor, target, before, null);
  }
  return buildDetails(target);
};

/** Task picker: tasks of a project of the admin's team, by name or key, paginated. */
export const searchProjectTasks = async (
  actor: IPassportSession,
  projectId: unknown,
  query: { search?: unknown; page?: unknown; size?: unknown }
): Promise<{ total: number; data: IOverrideTaskOption[] }> => {
  if (!isUuid(projectId)) throw new AccessOverrideError(400, "A valid project id is required");
  const project = await db.query(
    "SELECT 1 FROM projects WHERE id = $1::UUID AND team_id = $2::UUID AND deleted_at IS NULL",
    [projectId, actor.team_id]
  );
  if (!project.rowCount) throw new AccessOverrideError(404, "Project not found in your team");

  const search = typeof query.search === "string" ? query.search.trim().slice(0, 200) : "";
  const size = Math.min(Math.max(Number.parseInt(String(query.size ?? 20), 10) || 20, 1), TASK_SEARCH_MAX_PAGE_SIZE);
  const page = Math.max(Number.parseInt(String(query.page ?? 1), 10) || 1, 1);
  const pattern = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const where = `t.project_id = $1::UUID AND t.deleted_at IS NULL
    AND ($2 = '' OR t.name ILIKE $3 OR (COALESCE(p.key, '') || '-' || t.task_no::TEXT) ILIKE $3)`;

  const [countResult, rows] = await Promise.all([
    db.query(`SELECT COUNT(*)::INT AS total FROM tasks t JOIN projects p ON p.id = t.project_id WHERE ${where}`, [
      projectId,
      search,
      pattern,
    ]),
    db.query(
      `SELECT ${TASK_OPTION_COLUMNS} ${TASK_OPTION_FROM}
       WHERE ${where}
       ORDER BY t.archived ASC, t.task_no DESC
       LIMIT $4 OFFSET $5`,
      [projectId, search, pattern, size, (page - 1) * size]
    ),
  ]);
  return { total: Number(countResult.rows[0]?.total ?? 0), data: rows.rows as IOverrideTaskOption[] };
};

/** "+ Add project": projects of the admin's team, by name, for the project picker. */
export const searchTeamProjects = async (
  actor: IPassportSession,
  query: { search?: unknown }
): Promise<Array<{ id: string; name: string; key: string | null; color_code: string | null }>> => {
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 200) : "";
  const pattern = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const result = await db.query(
    `SELECT id, name, key, color_code
     FROM projects
     WHERE team_id = $1::UUID AND deleted_at IS NULL
       AND ($2 = '' OR name ILIKE $3 OR COALESCE(key, '') ILIKE $3)
     ORDER BY LOWER(name) ASC
     LIMIT 50`,
    [actor.team_id, search, pattern]
  );
  return result.rows as Array<{ id: string; name: string; key: string | null; color_code: string | null }>;
};

