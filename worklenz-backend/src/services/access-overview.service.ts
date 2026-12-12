import { QueryResult } from "pg";
import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import {
  AccessLevel,
  classifyProjectAccess,
  IProjectAccessClassification,
  IMemberAccessSummary,
  IProjectTabsAccess,
  MemberAccessType,
  ProjectAccessKind,
  summarizeMemberAccess,
} from "../shared/access-overview";
import {
  assigneeScopeFromRow,
  buildAssigneeScopeColumnsSql,
  IAssigneeScopeRow,
  resolveAssigneeTaskScope,
} from "../shared/assignee-task-scope";
import { getMyTeamMemberIds } from "../shared/my-team-scope";
import {
  buildIsPhaseOnlyAssigneeSql,
  buildPhaseOnlyAccessConditionSql,
  buildScopedPhaseIdsSql,
  IPhaseOnlyRow,
  phaseOnlyAccessFromRow,
} from "../shared/phase-only-access";
import {
  AccessOverrideLevel,
  buildEffectiveOverrideLevelSql,
  toAccessOverrideLevel,
} from "../shared/project-access-overrides";
import {
  buildPhaseVisibilityColumnsSql,
  IPhaseVisibilityRow,
  phaseVisibilityFromRow,
  phaseVisibilityNeedsReports,
  resolvePhaseVisibility,
} from "../shared/phase-visibility";
import {
  accessFromMembershipRow,
  applyProjectRoleGrants,
  buildProjectMembershipColumnsSql,
  getProjectAccess,
  IProjectMembershipRow,
  PROJECT_ROLE_CONTROLLED_PERMISSIONS,
} from "../shared/project-access";
import { getProjectRolePermissionsForPairs, userProjectKey } from "../shared/project-role-permissions";
import { getEffectiveTeamRole, hasTeamAdminPrivileges } from "../shared/team-permissions";
import { buildActiveMemberRowsSql, buildMemberSession, IMemberSessionRow } from "../shared/view-as";

/**
 * Access Overview (Admin Center > Access Overview): for every active member of the admin's team,
 * which projects they see and how much of each.
 *
 * Computed live on every call, from the same rules the app enforces for each (member, project):
 * getProjectAccess (shared/project-access.ts), resolveAssigneeTaskScope
 * (shared/assignee-task-scope.ts: restrict_tasks_to_assignee and phase-only task scope) and
 * resolvePhaseVisibility / resolvePhaseOnlyAccess (shared/phase-visibility.ts, phase-only-access.ts),
 * each answered for the member's own session (built like the "View as" session).
 *
 * Cost: those helpers read one (user, project) at a time, which for ~150 members x ~300 projects
 * would be tens of thousands of queries. They are therefore split into their SQL (the shared
 * column builders) and their pure rules (accessFromMembershipRow + applyProjectRoleGrants,
 * assigneeScopeFromRow, phaseOnlyAccessFromRow, phaseVisibilityFromRow), which the helpers
 * themselves use. Here the SQL runs once for every candidate pair of the team, the permission
 * scheme grants are read once (getProjectRolePermissionsForPairs), Team Leads' reports once per
 * Team Lead, and the pure rules give the answer: a handful of queries in total.
 * describeMemberProjectAccess calls the per-request helpers for one pair; the specs check both agree.
 *
 * Owners/Admins see every project. For everyone else the candidates are the projects they are a
 * member of, hold phase-only access to or have an access override on (set from this page,
 * project-access-overrides.ts); any other project is invisible to them (same as the project list
 * filter). Every project line says whether its access comes from an override ("Set by admin").
 */

export type OverviewRole = "Owner" | "Admin" | "Team Lead" | "Member" | "Guest";

export interface IAccessOverviewPhase {
  id: string;
  name: string;
}

/** An access override on a project line ("Set by admin"). */
export interface IAccessOverviewOverride {
  level: AccessOverrideLevel;
  updated_at: string;
  updated_by_name: string | null;
  /** 'tasks' overrides: how many tasks are granted. */
  granted_task_count: number;
}

export interface IAccessOverviewProject {
  project_id: string;
  project_name: string;
  kind: ProjectAccessKind;
  level: AccessLevel | null;
  phases: IAccessOverviewPhase[];
  phase_grouping_limited: boolean;
  tabs: IProjectTabsAccess;
  /** The override behind this line, or null when access comes from membership ("Automatic"). */
  override: IAccessOverviewOverride | null;
}

export interface IAccessOverviewMember {
  team_member_id: string;
  user_id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  role: OverviewRole;
  is_admin: boolean;
  flags: {
    can_assign_project_team_leads: boolean;
    can_create_projects_from_templates: boolean;
  };
  access_type: MemberAccessType;
  counts: {
    whole_projects: number;
    phase_projects: number;
    phases: number;
    task_projects: number;
  };
  projects: IAccessOverviewProject[];
}

export interface IAccessOverview {
  generated_at: string;
  team_id: string;
  total_projects: number;
  members: IAccessOverviewMember[];
}

export const toOverviewRole = (session: IPassportSession): OverviewRole => {
  if (session.owner) return "Owner";
  if (session.is_guest) return "Guest";
  return getEffectiveTeamRole(session);
};

interface IPairRow {
  team_member_id: string;
  user_id: string;
  project_id: string;
  project_name: string;
  membership: IProjectMembershipRow | null;
  scope: IAssigneeScopeRow | null;
  visibility: IPhaseVisibilityRow | null;
  po_team_member_id: string | null;
  po_phase_ids: string[] | null;
  po_override_level: string | null;
  ov_level: string | null;
  ov_updated_at: string | null;
  ov_updated_by_name: string | null;
  ov_granted_task_count: number | null;
}

/**
 * Every candidate (member, project) pair of the team with the rows each access helper reads, in
 * one query. Candidates: project membership, or phase-only assignment (same SQL as the app's own
 * phase-only check). `$1` team id, `$2` team member ids. Aliases match the shared column builders.
 */
const buildPairsSql = (): string => `
  SELECT tm.id AS team_member_id,
         tm.user_id,
         p.id AS project_id,
         p.name AS project_name,
         row_to_json(m) AS membership,
         row_to_json(s) AS scope,
         row_to_json(v) AS visibility,
         po.team_member_id AS po_team_member_id,
         po.phase_ids AS po_phase_ids,
         po.override_level AS po_override_level,
         pao.level AS ov_level,
         pao.updated_at AS ov_updated_at,
         ov_by.name AS ov_updated_by_name,
         CASE WHEN pao.level = 'tasks' THEN (
           SELECT COUNT(*)::INT FROM project_access_task_grants patg
           WHERE patg.project_id = p.id AND patg.team_member_id = tm.id
         ) END AS ov_granted_task_count
  FROM team_members tm
         JOIN teams t ON t.id = tm.team_id
         LEFT JOIN roles r ON r.id = tm.role_id
         JOIN projects p ON p.team_id = tm.team_id AND p.deleted_at IS NULL
         LEFT JOIN project_members pm ON pm.team_member_id = tm.id AND pm.project_id = p.id
         LEFT JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
         LEFT JOIN project_access_overrides pao ON pao.project_id = p.id AND pao.team_member_id = tm.id
         LEFT JOIN users ov_by ON ov_by.id = pao.updated_by
         LEFT JOIN LATERAL (SELECT ${buildProjectMembershipColumnsSql()}) m ON TRUE
         LEFT JOIN LATERAL (SELECT ${buildAssigneeScopeColumnsSql("tm.user_id", "r")}) s ON TRUE
         LEFT JOIN LATERAL (SELECT ${buildPhaseVisibilityColumnsSql()}) v ON TRUE
         LEFT JOIN LATERAL (
           SELECT tm.id AS team_member_id,
                  ARRAY(${buildScopedPhaseIdsSql("p.id", "tm.id")}) AS phase_ids,
                  ${buildEffectiveOverrideLevelSql("p.id", "tm", "r")} AS override_level
           WHERE ${buildPhaseOnlyAccessConditionSql("tm.user_id")}
         ) po ON TRUE
  WHERE tm.team_id = $1::UUID
    AND tm.id = ANY($2::UUID[])
    AND tm.active IS TRUE
    AND (pm.id IS NOT NULL OR pao.id IS NOT NULL OR ${buildIsPhaseOnlyAssigneeSql("p.id", "tm", "r")})
  ORDER BY p.name ASC
`;

/**
 * Runs one read with PostgreSQL's JIT compiler off for that transaction only. The planner's cost
 * estimate for the correlated access sub-queries is high enough to trigger JIT, whose compile time
 * (seconds) dwarfs the actual execution (a few hundred ms for 150 members x 300 projects).
 */
const queryWithoutJit = async (sql: string, params: unknown[]): Promise<QueryResult> => {
  const client = await db.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL jit = off");
    const result = await client.query(sql, params);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
};

/**
 * What every candidate pair sees, with the helpers' pure rules over the batch rows (see the module
 * comment). Keyed by team member id.
 */
const classifyPairs = async (
  teamId: string,
  sessions: Map<string, IPassportSession>,
  teamMemberIds: string[]
): Promise<Array<{ row: IPairRow; classification: IProjectAccessClassification }>> => {
  if (!teamMemberIds.length) return [];
  const pairs = (await queryWithoutJit(buildPairsSql(), [teamId, teamMemberIds])).rows as IPairRow[];

  const sessionOf = (row: IPairRow) => sessions.get(row.team_member_id) as IPassportSession;
  const partials = pairs.map((row) => {
    const session = sessionOf(row);
    const membership = accessFromMembershipRow(session, row.membership ?? undefined);
    const phaseOnly = phaseOnlyAccessFromRow(
      row.po_team_member_id
        ? ({ team_member_id: row.po_team_member_id, phase_ids: row.po_phase_ids, override_level: row.po_override_level } as IPhaseOnlyRow)
        : undefined
    );
    return { row, session, membership, phaseOnly };
  });

  const needingGrants = partials.filter((item) => item.membership.needsRoleGrants);
  const grants = await getProjectRolePermissionsForPairs(
    teamId,
    needingGrants.map((item) => ({ userId: item.row.user_id, projectId: item.row.project_id })),
    PROJECT_ROLE_CONTROLLED_PERMISSIONS
  );

  const leadIds = [
    ...new Set(
      partials
        .filter((item) => !item.phaseOnly && phaseVisibilityNeedsReports(item.row.visibility ?? undefined))
        .map((item) => item.row.team_member_id)
    ),
  ];
  const reportsByLead = new Map(
    await Promise.all(leadIds.map(async (id) => [id, await getMyTeamMemberIds(id, teamId)] as const))
  );

  return partials.map(({ row, session, membership, phaseOnly }) => {
    const access = membership.needsRoleGrants
      ? applyProjectRoleGrants(membership.access, grants.get(userProjectKey(row.user_id, row.project_id)) ?? [])
      : membership.access;
    const scope = assigneeScopeFromRow(row.scope ?? undefined, session);
    const visibility = phaseVisibilityFromRow(
      session,
      row.visibility ?? undefined,
      phaseOnly ? phaseOnly.phaseIds : null,
      reportsByLead.get(row.team_member_id) ?? []
    );
    return { row, classification: classifyProjectAccess(access, scope, visibility) };
  });
};

/** What one member sees in one project, from the app's own access helpers. */
export const describeMemberProjectAccess = async (session: IPassportSession, projectId: string) => {
  const [access, scope, visibility] = await Promise.all([
    getProjectAccess(session, projectId),
    resolveAssigneeTaskScope(session.id, projectId, session),
    resolvePhaseVisibility(session, projectId),
  ]);
  return classifyProjectAccess(access, scope, visibility);
};

/** The override of a pair row ("Set by admin"), or null when there is none. */
const toOverviewOverride = (row: IPairRow): IAccessOverviewOverride | null => {
  const level = toAccessOverrideLevel(row.ov_level);
  if (!level) return null;
  return {
    level,
    updated_at: row.ov_updated_at ? new Date(row.ov_updated_at).toISOString() : new Date(0).toISOString(),
    updated_by_name: row.ov_updated_by_name ?? null,
    granted_task_count: Number(row.ov_granted_task_count ?? 0),
  };
};

const toMemberEntry = (
  session: IPassportSession,
  row: IMemberSessionRow,
  projects: IAccessOverviewProject[],
  summary: IMemberAccessSummary
): IAccessOverviewMember => ({
  team_member_id: row.team_member_id,
  user_id: row.user_id,
  name: row.name,
  email: row.email,
  avatar_url: row.avatar_url,
  role: toOverviewRole(session),
  is_admin: hasTeamAdminPrivileges(session),
  flags: {
    can_assign_project_team_leads: session.can_assign_project_team_leads === true,
    can_create_projects_from_templates: session.can_create_projects_from_templates === true,
  },
  access_type: summary.accessType,
  counts: {
    whole_projects: summary.wholeProjects,
    phase_projects: summary.phaseProjects,
    phases: summary.phases,
    task_projects: summary.taskProjects,
  },
  projects,
});

export const buildAccessOverview = async (actor: IPassportSession): Promise<IAccessOverview> => {
  const teamId = actor.team_id as string;

  const [membersResult, projectCountResult] = await Promise.all([
    db.query(`${buildActiveMemberRowsSql()} ORDER BY LOWER(COALESCE(u.name, u.email)) ASC`, [teamId]),
    db.query("SELECT COUNT(*)::INT AS total FROM projects WHERE team_id = $1::UUID AND deleted_at IS NULL", [teamId]),
  ]);
  const rows = membersResult.rows as IMemberSessionRow[];
  const sessions = new Map(rows.map((row) => [row.team_member_id, buildMemberSession(actor, row)]));

  const restrictedIds = rows
    .filter((row) => !hasTeamAdminPrivileges(sessions.get(row.team_member_id)))
    .map((row) => row.team_member_id);

  const classified = (await classifyPairs(teamId, sessions, restrictedIds)).map(({ row, classification }) => ({
    candidate: row,
    classification,
  }));

  const phaseIds = [...new Set(classified.flatMap((item) => item.classification.phaseIds))];
  const phaseNames = new Map<string, { name: string; sort: number }>();
  if (phaseIds.length) {
    const phasesResult = await db.query(
      "SELECT id, name, COALESCE(sort_index, 0) AS sort FROM project_phases WHERE id = ANY($1::UUID[])",
      [phaseIds]
    );
    for (const phase of phasesResult.rows as Array<{ id: string; name: string; sort: number }>) {
      phaseNames.set(phase.id, { name: phase.name, sort: phase.sort });
    }
  }

  const projectsByMember = new Map<string, IAccessOverviewProject[]>();
  for (const { candidate, classification } of classified) {
    const phases = classification.phaseIds
      .filter((id) => phaseNames.has(id))
      .sort((a, b) => (phaseNames.get(a)?.sort ?? 0) - (phaseNames.get(b)?.sort ?? 0))
      .map((id) => ({ id, name: phaseNames.get(id)?.name ?? "" }));
    const list = projectsByMember.get(candidate.team_member_id) ?? [];
    list.push({
      project_id: candidate.project_id,
      project_name: candidate.project_name,
      kind: classification.kind,
      level: classification.level,
      phases,
      phase_grouping_limited: classification.phaseGroupingLimited,
      tabs: classification.tabs,
      override: toOverviewOverride(candidate),
    });
    projectsByMember.set(candidate.team_member_id, list);
  }

  const members = rows.map((row) => {
    const session = sessions.get(row.team_member_id) as IPassportSession;
    const isAdmin = hasTeamAdminPrivileges(session);
    const projects = isAdmin ? [] : projectsByMember.get(row.team_member_id) ?? [];
    const summary = summarizeMemberAccess(
      isAdmin,
      projects.map((project) => ({ level: project.level, phaseIds: project.phases.map((phase) => phase.id) }))
    );
    return toMemberEntry(session, row, projects, summary);
  });

  return {
    generated_at: new Date().toISOString(),
    team_id: teamId,
    total_projects: Number(projectCountResult.rows[0]?.total ?? 0),
    members,
  };
};
