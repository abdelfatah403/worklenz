/**
 * Admin Center > Access Overview: admin-only, active members only, and every (member, project)
 * answer agrees with the access helpers the app enforces (getProjectAccess,
 * resolveAssigneeTaskScope, resolvePhaseVisibility / resolvePhaseOnlyAccess).
 *
 * The database is a small in-memory "world" that answers the SQL of those helpers, so the overview
 * and the direct helper calls below read exactly the same data through the same code.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

jest.mock("../shared/utils", () => ({
  log_error: jest.fn(),
}));

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { accessOverviewAdminValidator } from "../controllers/access-overview-controller";
import AccessOverviewController from "../controllers/access-overview-controller";
import { buildAccessOverview, describeMemberProjectAccess, IAccessOverviewMember } from "../services/access-overview.service";
import {
  ACCESS_LEVELS,
  classifyProjectAccess,
  MEMBER_ACCESS_TYPES,
  PROJECT_ACCESS_KINDS,
  summarizeMemberAccess,
} from "../shared/access-overview";
import { resolveAssigneeTaskScope } from "../shared/assignee-task-scope";
import { resolvePhaseOnlyAccess } from "../shared/phase-only-access";
import { resolvePhaseVisibility } from "../shared/phase-visibility";
import { getProjectAccess } from "../shared/project-access";
import { IProjectAccess } from "../shared/project-access.types";
import { TEAM_ROLE_NAMES } from "../shared/team-permissions";
import { buildMemberSession, IMemberSessionRow } from "../shared/view-as";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedConnect = db.connect as jest.Mock;

const TEAM = "00000000-0000-4000-8000-000000000001";
const P_WHOLE = "00000000-0000-4000-8000-0000000000a1"; // restrict_tasks_to_assignee OFF
const P_RESTRICTED = "00000000-0000-4000-8000-0000000000a2"; // restrict_tasks_to_assignee ON
const P_PHASES = "00000000-0000-4000-8000-0000000000a3"; // phase assignees enabled
const P_NOBODY = "00000000-0000-4000-8000-0000000000a4";
const PH_DESIGN = "00000000-0000-4000-8000-0000000000b1";
const PH_3DS = "00000000-0000-4000-8000-0000000000b2";

const PROJECTS: Record<string, { name: string; restrict: boolean }> = {
  [P_WHOLE]: { name: "Amlak Taiba 15", restrict: false },
  [P_RESTRICTED]: { name: "Project Y", restrict: true },
  [P_PHASES]: { name: "Project X", restrict: false },
  [P_NOBODY]: { name: "Project W", restrict: false },
};
const PHASES: Record<string, { name: string; sort: number }> = {
  [PH_DESIGN]: { name: "Design", sort: 0 },
  [PH_3DS]: { name: "3Ds", sort: 1 },
};

interface IWorldMember {
  key: string;
  userId: string;
  teamMemberId: string;
  name: string;
  role: "Owner" | "Admin" | "Team Lead" | "Member";
  isAdmin?: boolean;
  /** projectId -> access level key (null = plain member) */
  memberships: Record<string, string | null>;
  /** projectId -> phase ids (phase-only access) */
  phaseOnly: Record<string, string[]>;
}

const member = (
  index: number,
  key: string,
  role: IWorldMember["role"],
  memberships: IWorldMember["memberships"] = {},
  phaseOnly: IWorldMember["phaseOnly"] = {}
): IWorldMember => ({
  key,
  userId: `10000000-0000-4000-8000-00000000000${index}`,
  teamMemberId: `20000000-0000-4000-8000-00000000000${index}`,
  name: key,
  role,
  isAdmin: role === "Admin" || role === "Owner",
  memberships,
  phaseOnly,
});

const ADMIN = member(1, "Admin Ann", "Admin");
const TEAM_LEAD = member(2, "Lead Lina", "Team Lead", { [P_WHOLE]: null });
const PHASE_ONLY = member(3, "Phase Pia", "Member", {}, { [P_PHASES]: [PH_DESIGN, PH_3DS] });
const RESTRICTED = member(4, "Tasks Tom", "Member", { [P_RESTRICTED]: null });
const WHOLE = member(5, "Whole Wes", "Member", { [P_WHOLE]: null });
const PM = member(6, "Manager Mo", "Member", { [P_RESTRICTED]: "PROJECT_MANAGER" });
const NON_MEMBER = member(7, "Nobody Ned", "Member");
const MIXED = member(8, "Mixed Max", "Member", { [P_WHOLE]: null, [P_RESTRICTED]: null }, { [P_PHASES]: [PH_DESIGN] });
const WORLD = [ADMIN, TEAM_LEAD, PHASE_ONLY, RESTRICTED, WHOLE, PM, NON_MEMBER, MIXED];

const byUser = (userId: string) => WORLD.find((m) => m.userId === userId);
const byMemberId = (teamMemberId: string) => WORLD.find((m) => m.teamMemberId === teamMemberId);

const memberRow = (m: IWorldMember): IMemberSessionRow => ({
  team_member_id: m.teamMemberId,
  user_id: m.userId,
  name: m.name,
  email: `${m.key.replace(/\s/g, ".").toLowerCase()}@example.test`,
  avatar_url: null,
  timezone: null,
  timezone_name: null,
  role_name: m.role,
  is_owner: m.role === "Owner",
  is_admin: !!m.isAdmin,
  is_guest_flag: false,
  can_assign_project_team_leads: m === TEAM_LEAD,
  can_create_projects_from_templates: false,
});

const ACTOR: IPassportSession = {
  id: ADMIN.userId,
  name: ADMIN.name,
  team_id: TEAM,
  team_member_id: ADMIN.teamMemberId,
  owner: false,
  is_admin: true,
  role_name: "Admin",
  organization_id: "30000000-0000-4000-8000-000000000001",
};

const isMember = (m: IWorldMember, projectId: string) => projectId in m.memberships;
const phaseOnlyIds = (m: IWorldMember, projectId: string) =>
  !m.isAdmin && !isMember(m, projectId) ? m.phaseOnly[projectId] ?? [] : [];

const membershipRow = (m: IWorldMember, projectId: string) => ({
  team_role: m.role,
  is_guest: false,
  active: true,
  access_level: m.memberships[projectId] ?? null,
  finance_access: false,
  can_create_projects_from_templates: false,
  is_project_member: isMember(m, projectId),
  is_phase_only: phaseOnlyIds(m, projectId).length > 0,
  project_team_id: TEAM,
});
const roleContextRow = (m: IWorldMember, projectId: string) => ({
  team_id: TEAM,
  project_id: projectId,
  role_name: m.role,
  owner: m.role === "Owner",
  is_team_guest: false,
  is_project_member: isMember(m, projectId),
  is_project_guest: false,
  is_project_manager: m.memberships[projectId] === "PROJECT_MANAGER",
  assigned_scheme_id: null,
  is_phase_only: phaseOnlyIds(m, projectId).length > 0,
  assigned_roles: [],
});
const scopeRow = (m: IWorldMember, projectId: string) => {
  const phases = phaseOnlyIds(m, projectId);
  return {
    restrict_on: PROJECTS[projectId].restrict,
    team_member_id: m.teamMemberId,
    is_privileged_role: m.role !== "Member",
    is_guest: false,
    is_project_manager: m.memberships[projectId] === "PROJECT_MANAGER",
    is_phase_only: phases.length > 0,
    assigned_phase_ids: phases,
  };
};
const visibilityRow = (m: IWorldMember, projectId: string) => ({
  team_member_id: m.teamMemberId,
  role_name: m.role,
  is_exempt: m.memberships[projectId] === "PROJECT_MANAGER",
});
const candidateProjects = (m: IWorldMember) =>
  Object.keys(PROJECTS).filter((projectId) => isMember(m, projectId) || phaseOnlyIds(m, projectId).length > 0);

/** Answers the SQL of the overview and of the real access helpers from WORLD. */
const fakeQuery = async (sql: string, params: unknown[] = []) => {
  // Access Overview: every candidate pair with the rows of each helper (one query).
  if (sql.includes("row_to_json(m) AS membership")) {
    expect(params[0]).toBe(TEAM);
    const ids = params[1] as string[];
    return createQueryResult(ids.flatMap((id) => {
      const m = byMemberId(id);
      if (!m) return [];
      return candidateProjects(m).map((projectId) => {
        const phases = phaseOnlyIds(m, projectId);
        return {
          team_member_id: m.teamMemberId,
          user_id: m.userId,
          project_id: projectId,
          project_name: PROJECTS[projectId].name,
          membership: membershipRow(m, projectId),
          scope: scopeRow(m, projectId),
          visibility: visibilityRow(m, projectId),
          po_team_member_id: phases.length ? m.teamMemberId : null,
          po_phase_ids: phases.length ? phases : null,
        };
      });
    }));
  }
  // Access Overview: role contexts of many pairs (getProjectRolePermissionsForPairs).
  if (sql.includes("pair_user_id")) {
    const [userIds, projectIds] = params as string[][];
    return createQueryResult(userIds.flatMap((userId, index) => {
      const m = byUser(userId);
      return m ? [{ pair_user_id: userId, ...roleContextRow(m, projectIds[index]) }] : [];
    }));
  }
  if (sql.includes("FROM project_scheme_assignments psa") && sql.includes("p.team_id = $1")) {
    return createQueryResult([]);
  }
  if (sql.includes("AS project_team_id")) {
    const [projectId, userId] = params as string[];
    const m = byUser(userId);
    if (!m) return createQueryResult([{ project_team_id: TEAM, team_role: null }]);
    return createQueryResult([{
      team_role: m.role,
      is_guest: false,
      active: true,
      access_level: m.memberships[projectId] ?? null,
      finance_access: false,
      can_create_projects_from_templates: false,
      is_project_member: isMember(m, projectId),
      is_phase_only: phaseOnlyIds(m, projectId).length > 0,
      project_team_id: TEAM,
    }]);
  }
  if (sql.includes("AS assigned_roles")) {
    const [userId, projectId] = params as string[];
    const m = byUser(userId);
    if (!m) return createQueryResult([]);
    return createQueryResult([roleContextRow(m, projectId)]);
  }
  if (sql.includes("FROM permission_schemes ps")) return createQueryResult([]);
  if (sql.includes("AS restrict_on")) {
    const [userId, projectId] = params as string[];
    const m = byUser(userId);
    if (!m) return createQueryResult([]);
    return createQueryResult([scopeRow(m, projectId)]);
  }
  if (sql.includes("AS is_exempt")) {
    const [userId, projectId] = params as string[];
    const m = byUser(userId);
    if (!m) return createQueryResult([]);
    return createQueryResult([visibilityRow(m, projectId)]);
  }
  if (sql.includes("AS phase_ids")) {
    const [userId, projectId] = params as string[];
    const m = byUser(userId);
    const phases = m ? phaseOnlyIds(m, projectId) : [];
    return createQueryResult(phases.length ? [{ team_member_id: m?.teamMemberId, phase_ids: phases }] : []);
  }
  if (sql.includes("WITH RECURSIVE my_team")) return createQueryResult([]);
  if (sql.includes("AS is_guest_flag")) return createQueryResult(WORLD.map(memberRow));
  if (sql.includes("COUNT(*)::INT AS total FROM projects")) {
    return createQueryResult([{ total: Object.keys(PROJECTS).length }]);
  }
  if (sql.includes("FROM project_phases WHERE id = ANY")) {
    const ids = params[0] as string[];
    return createQueryResult(ids.map((id) => ({ id, name: PHASES[id].name, sort: PHASES[id].sort })));
  }
  throw new Error(`Unexpected SQL in access overview spec: ${sql.slice(0, 120)}`);
};

const sessionOf = (m: IWorldMember) => buildMemberSession(ACTOR, memberRow(m));
const entryOf = (members: IAccessOverviewMember[], m: IWorldMember) => {
  const entry = members.find((e) => e.team_member_id === m.teamMemberId);
  if (!entry) throw new Error(`No overview row for ${m.key}`);
  return entry;
};
const projectOf = (entry: IAccessOverviewMember, projectId: string) =>
  entry.projects.find((p) => p.project_id === projectId);

describe("Access Overview", () => {
  beforeEach(() => {
    mockedQuery.mockImplementation(fakeQuery);
    // The pairs query runs on a dedicated client (JIT off for that transaction).
    mockedConnect.mockImplementation(async () => ({
      query: async (sql: string, params?: unknown[]) =>
        /^(BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(sql) ? createQueryResult([]) : fakeQuery(sql, params),
      release: jest.fn(),
    }));
  });

  describe("admin-only (server-enforced)", () => {
    const run = (user: IPassportSession | undefined, viewAsActor?: IPassportSession) => {
      const req = createMockRequest({ user });
      req.viewAsActor = viewAsActor;
      const res = createMockResponse();
      const next = jest.fn();
      accessOverviewAdminValidator(req, res, next);
      return { res, next };
    };

    it.each([
      ["Owner", { owner: true, role_name: "Owner" }],
      ["Admin", { is_admin: true, role_name: "Admin" }],
    ])("lets an %s through", (_label, extra) => {
      const { res, next } = run({ id: "u", team_id: TEAM, ...extra });
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });

    it.each([
      ["Team Lead", { role_name: "Team Lead" }],
      ["Member", { role_name: "Member" }],
      ["Guest", { role_name: "Member", is_guest: true }],
    ])("returns 403 to a %s", (_label, extra) => {
      const { res, next } = run({ id: "u", team_id: TEAM, ...extra });
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(403);
    });

    it("returns 403 while the admin is viewing as someone (req.user is the member)", () => {
      const { res, next } = run(sessionOf(WHOLE), ACTOR);
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(403);
    });

    it("returns 403 without a session", () => {
      const { res } = run(undefined);
      expect(res.statusCode).toBe(403);
    });
  });

  describe("active members only", () => {
    it("lists only the rows of the active-member query, which excludes invites, deactivated and deleted users", async () => {
      const overview = await buildAccessOverview(ACTOR);
      const memberSql = mockedQuery.mock.calls.map(([sql]) => sql as string).find((sql) => sql.includes("AS is_guest_flag"));
      expect(memberSql).toContain("tm.active IS TRUE");
      expect(memberSql).toContain("tm.user_id IS NOT NULL");
      expect(memberSql).toContain("u.is_deleted IS NOT TRUE");
      expect(mockedQuery.mock.calls.find(([sql]) => (sql as string).includes("AS is_guest_flag"))?.[1]).toEqual([TEAM]);
      expect(overview.members.map((e) => e.team_member_id).sort()).toEqual(WORLD.map((m) => m.teamMemberId).sort());
      expect(overview.total_projects).toBe(4);
      expect(Date.parse(overview.generated_at)).not.toBeNaN();
    });

    it("is served by the controller with done=true", async () => {
      const req = createMockRequest({ user: ACTOR });
      const res = createMockResponse();
      await AccessOverviewController.get(req, res);
      expect(res.statusCode).toBe(200);
      expect(res.body.done).toBe(true);
      expect(res.body.body.members).toHaveLength(WORLD.length);
    });
  });

  describe("agrees with the real access helpers", () => {
    let members: IAccessOverviewMember[];
    beforeEach(async () => {
      members = (await buildAccessOverview(ACTOR)).members;
    });

    it("admin: All projects, and getProjectAccess grants every project, even without membership", async () => {
      const entry = entryOf(members, ADMIN);
      expect(entry.role).toBe("Admin");
      expect(entry.access_type).toBe(MEMBER_ACCESS_TYPES.ALL_PROJECTS);
      expect(entry.projects).toEqual([]);
      const access = await getProjectAccess(sessionOf(ADMIN), P_NOBODY);
      expect(access.isProjectMember).toBe(true);
      expect(access.permissions.settings).toBe(true);
    });

    it("Team Lead project member: whole project, as getProjectAccess and the assignee scope say", async () => {
      const entry = entryOf(members, TEAM_LEAD);
      const project = projectOf(entry, P_WHOLE);
      const session = sessionOf(TEAM_LEAD);
      const access = await getProjectAccess(session, P_WHOLE);
      const scope = await resolveAssigneeTaskScope(session.id, P_WHOLE, session);
      expect(access.teamRole).toBe(TEAM_ROLE_NAMES.TEAM_LEAD);
      expect(access.isProjectMember).toBe(true);
      expect(scope.applyFilter).toBe(false);
      expect(project?.kind).toBe(PROJECT_ACCESS_KINDS.TEAM_LEAD);
      expect(project?.level).toBe(ACCESS_LEVELS.WHOLE_PROJECT);
      expect(project?.tabs.settings).toBe(access.permissions.settings);
      expect(project?.tabs.finance).toBe(access.permissions.finance);
      expect(entry.flags.can_assign_project_team_leads).toBe(true);
      // Not a member of the other projects: no row, and getProjectAccess denies them.
      expect(projectOf(entry, P_NOBODY)).toBeUndefined();
      expect((await getProjectAccess(session, P_NOBODY)).permissions.tasks).toBe(false);
    });

    it("phase-only assignee: Phases level with exactly the phases resolvePhaseOnlyAccess returns", async () => {
      const entry = entryOf(members, PHASE_ONLY);
      const project = projectOf(entry, P_PHASES);
      const session = sessionOf(PHASE_ONLY);
      const phaseOnly = await resolvePhaseOnlyAccess(session.id, P_PHASES);
      const access = await getProjectAccess(session, P_PHASES);
      const visibility = await resolvePhaseVisibility(session, P_PHASES);
      expect(access.isPhaseOnly).toBe(true);
      expect(visibility).toEqual({ restricted: true, memberIds: [], phaseIds: [PH_DESIGN, PH_3DS] });
      expect(project?.kind).toBe(PROJECT_ACCESS_KINDS.PHASE_ONLY);
      expect(project?.level).toBe(ACCESS_LEVELS.PHASES);
      expect(project?.phases.map((p) => p.id)).toEqual(phaseOnly?.phaseIds);
      expect(project?.phases.map((p) => p.name)).toEqual(["Design", "3Ds"]);
      expect(project?.tabs.settings).toBe(false);
      expect(entry.access_type).toBe(MEMBER_ACCESS_TYPES.PHASES);
      expect(entry.counts).toEqual({ whole_projects: 0, phase_projects: 1, phases: 2, task_projects: 0 });
    });

    it("member with restrict_tasks_to_assignee ON: Tasks level, as resolveAssigneeTaskScope applies the filter", async () => {
      const entry = entryOf(members, RESTRICTED);
      const session = sessionOf(RESTRICTED);
      const scope = await resolveAssigneeTaskScope(session.id, P_RESTRICTED, session);
      expect(scope.applyFilter).toBe(true);
      expect(scope.phaseIds).toBeUndefined();
      expect(projectOf(entry, P_RESTRICTED)?.kind).toBe(PROJECT_ACCESS_KINDS.MEMBER_ASSIGNED_TASKS);
      expect(projectOf(entry, P_RESTRICTED)?.level).toBe(ACCESS_LEVELS.TASKS);
      expect(entry.access_type).toBe(MEMBER_ACCESS_TYPES.TASKS);
    });

    it("member with restrict_tasks_to_assignee OFF: whole project (Phase grouping limited to their tasks)", async () => {
      const entry = entryOf(members, WHOLE);
      const session = sessionOf(WHOLE);
      const scope = await resolveAssigneeTaskScope(session.id, P_WHOLE, session);
      const visibility = await resolvePhaseVisibility(session, P_WHOLE);
      expect(scope.applyFilter).toBe(false);
      expect(visibility).toEqual({ restricted: true, memberIds: [WHOLE.teamMemberId] });
      const project = projectOf(entry, P_WHOLE);
      expect(project?.kind).toBe(PROJECT_ACCESS_KINDS.MEMBER_WHOLE_PROJECT);
      expect(project?.level).toBe(ACCESS_LEVELS.WHOLE_PROJECT);
      expect(project?.phase_grouping_limited).toBe(true);
      expect(entry.access_type).toBe(MEMBER_ACCESS_TYPES.WHOLE_PROJECTS);
    });

    it("project manager: whole project even with restrict_tasks_to_assignee ON", async () => {
      const entry = entryOf(members, PM);
      const session = sessionOf(PM);
      const access = await getProjectAccess(session, P_RESTRICTED);
      const scope = await resolveAssigneeTaskScope(session.id, P_RESTRICTED, session);
      expect(access.isProjectManager).toBe(true);
      expect(scope.applyFilter).toBe(false);
      expect(projectOf(entry, P_RESTRICTED)?.kind).toBe(PROJECT_ACCESS_KINDS.PROJECT_MANAGER);
      expect(projectOf(entry, P_RESTRICTED)?.level).toBe(ACCESS_LEVELS.WHOLE_PROJECT);
      expect(projectOf(entry, P_RESTRICTED)?.phase_grouping_limited).toBe(false);
    });

    it("non-member: no projects, and getProjectAccess denies every project", async () => {
      const entry = entryOf(members, NON_MEMBER);
      expect(entry.projects).toEqual([]);
      expect(entry.access_type).toBe(MEMBER_ACCESS_TYPES.NONE);
      for (const projectId of Object.keys(PROJECTS)) {
        const access = await getProjectAccess(sessionOf(NON_MEMBER), projectId);
        expect(access.isProjectMember).toBe(false);
        expect(access.isPhaseOnly).toBeFalsy();
        expect(access.permissions.tasks).toBe(false);
      }
    });

    it("every row equals what the per-request helpers return for that member and project", async () => {
      let compared = 0;
      for (const m of WORLD) {
        const entry = entryOf(members, m);
        for (const project of entry.projects) {
          const viaHelpers = await describeMemberProjectAccess(sessionOf(m), project.project_id);
          expect({ kind: project.kind, level: project.level, phases: project.phases.map((p) => p.id), limited: project.phase_grouping_limited, tabs: project.tabs })
            .toEqual({ kind: viaHelpers.kind, level: viaHelpers.level, phases: viaHelpers.phaseIds, limited: viaHelpers.phaseGroupingLimited, tabs: viaHelpers.tabs });
          compared += 1;
        }
      }
      expect(compared).toBe(8);
    });

    it("reads everything in a handful of queries, not one per member and project", async () => {
      mockedQuery.mockClear();
      mockedConnect.mockClear();
      await buildAccessOverview(ACTOR);
      expect(mockedQuery.mock.calls.length + mockedConnect.mock.calls.length).toBeLessThanOrEqual(8);
    });

    it("mixed levels across projects: Mixed with counters per level", () => {
      const entry = entryOf(members, MIXED);
      expect(entry.access_type).toBe(MEMBER_ACCESS_TYPES.MIXED);
      expect(entry.counts).toEqual({ whole_projects: 1, phase_projects: 1, phases: 1, task_projects: 1 });
      expect(projectOf(entry, P_WHOLE)?.level).toBe(ACCESS_LEVELS.WHOLE_PROJECT);
      expect(projectOf(entry, P_RESTRICTED)?.level).toBe(ACCESS_LEVELS.TASKS);
      expect(projectOf(entry, P_PHASES)?.level).toBe(ACCESS_LEVELS.PHASES);
    });
  });

  describe("classification (pure)", () => {
    const access = (overrides: Partial<IProjectAccess> = {}): IProjectAccess => ({
      teamRole: TEAM_ROLE_NAMES.MEMBER,
      isProjectManager: false,
      financeAccess: false,
      isGuest: false,
      isProjectMember: true,
      canCreateProjectsFromTemplates: false,
      permissions: {
        settings: false, statuses: false, phases: false, customColumns: true,
        members: { add: false, removeMember: false, changeMemberRole: false },
        tasks: true, saveAsTemplate: false, finance: false, archive: false, delete: false,
        move: false, assignPm: false, insights: false, files: true, updates: true, docs: true,
        roadmap: true, workload: true,
      },
      ...overrides,
    });
    const unrestricted = { restricted: false } as const;

    it("Tasks level for an assignee-filtered member", () => {
      expect(classifyProjectAccess(access(), { applyFilter: true, teamMemberId: "x" }, unrestricted).level)
        .toBe(ACCESS_LEVELS.TASKS);
    });

    it("Phases level for phase-only access, with the scope's phases", () => {
      const result = classifyProjectAccess(
        access({ isProjectMember: false, isPhaseOnly: true }),
        { applyFilter: true, teamMemberId: "x", phaseIds: ["p1"] },
        { restricted: true, memberIds: [], phaseIds: ["p1"] }
      );
      expect(result).toMatchObject({ kind: PROJECT_ACCESS_KINDS.PHASE_ONLY, level: ACCESS_LEVELS.PHASES, phaseIds: ["p1"] });
    });

    it("Whole project for Owner/Admin, Team Lead member, PM, guest and an unrestricted member", () => {
      const scope = { applyFilter: false, teamMemberId: "x" };
      expect(classifyProjectAccess(access({ teamRole: TEAM_ROLE_NAMES.ADMIN }), scope, unrestricted).kind).toBe(PROJECT_ACCESS_KINDS.ADMIN);
      expect(classifyProjectAccess(access({ teamRole: TEAM_ROLE_NAMES.TEAM_LEAD }), scope, unrestricted).kind).toBe(PROJECT_ACCESS_KINDS.TEAM_LEAD);
      expect(classifyProjectAccess(access({ isProjectManager: true }), scope, unrestricted).kind).toBe(PROJECT_ACCESS_KINDS.PROJECT_MANAGER);
      expect(classifyProjectAccess(access({ isGuest: true }), scope, unrestricted).kind).toBe(PROJECT_ACCESS_KINDS.GUEST);
      expect(classifyProjectAccess(access(), scope, unrestricted).level).toBe(ACCESS_LEVELS.WHOLE_PROJECT);
    });

    it("no level when the permission scheme hides the project", () => {
      const result = classifyProjectAccess(access({ isProjectMember: false }), { applyFilter: false, teamMemberId: "x" }, unrestricted);
      expect(result).toMatchObject({ kind: PROJECT_ACCESS_KINDS.NO_ACCESS, level: null });
    });

    it.each([
      [[ACCESS_LEVELS.WHOLE_PROJECT, ACCESS_LEVELS.WHOLE_PROJECT], MEMBER_ACCESS_TYPES.WHOLE_PROJECTS],
      [[ACCESS_LEVELS.PHASES], MEMBER_ACCESS_TYPES.PHASES],
      [[ACCESS_LEVELS.TASKS, ACCESS_LEVELS.TASKS], MEMBER_ACCESS_TYPES.TASKS],
      [[ACCESS_LEVELS.WHOLE_PROJECT, ACCESS_LEVELS.TASKS], MEMBER_ACCESS_TYPES.MIXED],
      [[ACCESS_LEVELS.PHASES, ACCESS_LEVELS.TASKS], MEMBER_ACCESS_TYPES.MIXED],
      [[], MEMBER_ACCESS_TYPES.NONE],
    ])("summary of %j is %s", (levels, expected) => {
      const summary = summarizeMemberAccess(false, levels.map((level) => ({ level, phaseIds: level === ACCESS_LEVELS.PHASES ? ["a", "b"] : [] })));
      expect(summary.accessType).toBe(expected);
    });

    it("admins are All projects whatever their rows", () => {
      expect(summarizeMemberAccess(true, []).accessType).toBe(MEMBER_ACCESS_TYPES.ALL_PROJECTS);
    });
  });
});
