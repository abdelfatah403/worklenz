/**
 * Access overrides (Admin Center > Access Overview > Edit): the pure rules every shared access helper
 * applies (project access, task scope, single-task view/edit/read-only, phase visibility, phase-only
 * access, Access Overview classification) and the admin API's authorization and validation.
 *
 * The same rules run against a real database in __tests__/access-overrides.integration.test.ts
 * (TEST_ACCESS_OVERRIDES_DATABASE_URL).
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), connect: jest.fn() },
}));

jest.mock("../services/audit-log.service", () => ({
  __esModule: true,
  logAuditEvent: jest.fn(),
  actorFromSessionUser: jest.fn((user: { id?: string; name?: string }) => ({ userId: user.id ?? null, name: user.name ?? "" })),
}));

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import AccessOverviewController, { accessOverviewAdminValidator } from "../controllers/access-overview-controller";
import { classifyProjectAccess, PROJECT_ACCESS_KINDS, ACCESS_LEVELS } from "../shared/access-overview";
import {
  assigneeScopeFromRow,
  buildAssigneeScopeReadonlyExpression,
  buildAssigneeVisibleTasksClause,
  IAssigneeScopeRow,
  ITaskAccessRow,
  taskEditFromRow,
  taskReadonlyFromRow,
  taskViewFromRow,
} from "../shared/assignee-task-scope";
import { phaseOnlyAccessFromRow } from "../shared/phase-only-access";
import { buildPhaseVisibilityFilter, IPhaseVisibilityRow, phaseVisibilityFromRow } from "../shared/phase-visibility";
import { applyProjectRoleGrants, buildProjectAccess } from "../shared/project-access";
import { IProjectMembershipContext } from "../shared/project-access.types";
import {
  buildEffectiveOverrideLevelSql,
  isAccessOverrideLevel,
  toAccessOverrideLevel,
} from "../shared/project-access-overrides";
import { PROJECT_ROLE_PERMISSIONS } from "../shared/organization-permissions";
import { TEAM_ROLE_NAMES, TeamRoleName } from "../shared/team-permissions";
import { AccessOverrideError, parseOverrideInput } from "../services/project-access-override.service";
import { logAuditEvent } from "../services/audit-log.service";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedConnect = db.connect as jest.Mock;

const TEAM = "00000000-0000-4000-8000-000000000001";
const PROJECT = "00000000-0000-4000-8000-0000000000a1";
const MEMBER_TM = "20000000-0000-4000-8000-000000000004";
const PHASE_A = "00000000-0000-4000-8000-0000000000b1";
const PHASE_B = "00000000-0000-4000-8000-0000000000b2";
const TASK = "00000000-0000-4000-8000-0000000000c1";

const ADMIN: IPassportSession = {
  id: "10000000-0000-4000-8000-000000000001",
  name: "Admin Ann",
  team_id: TEAM,
  team_member_id: "20000000-0000-4000-8000-000000000001",
  is_admin: true,
  owner: false,
  role_name: "Admin",
  organization_id: "30000000-0000-4000-8000-000000000001",
};

const ctx = (overrides: Partial<IProjectMembershipContext>): IProjectMembershipContext => ({
  teamRole: TEAM_ROLE_NAMES.MEMBER as TeamRoleName,
  isGuest: false,
  isActive: true,
  accessLevel: null,
  financeAccess: false,
  canCreateProjectsFromTemplates: false,
  isProjectMember: true,
  ...overrides,
});

const VIEW_ALL = [PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT];

describe("access overrides", () => {
  beforeEach(() => {
    mockedQuery.mockReset();
    mockedConnect.mockReset();
  });

  describe("levels", () => {
    it("accepts the four levels only", () => {
      expect(["whole_project", "phases", "tasks", "none"].every(isAccessOverrideLevel)).toBe(true);
      expect(isAccessOverrideLevel("all")).toBe(false);
      expect(toAccessOverrideLevel("weird")).toBeNull();
    });

    it("never applies to Owners/Admins, inactive members or guests outside the project (SQL)", () => {
      const sql = buildEffectiveOverrideLevelSql("p.id", "tm", "r");
      expect(sql).toContain("'Owner', 'Admin'");
      expect(sql).toContain("active");
      expect(sql).toContain("is_guest");
      expect(sql).toContain("project_access_overrides");
    });
  });

  describe("project access (getProjectAccess rules)", () => {
    it("whole_project gives a non-member plain Member rights, never settings or finance", () => {
      const access = buildProjectAccess(ctx({ isProjectMember: false, overrideLevel: "whole_project" }));
      expect(access.isProjectMember).toBe(true);
      expect(access.isPhaseOnly).toBeFalsy();
      expect(access.permissions.tasks).toBe(true);
      expect(access.permissions.files).toBe(true);
      expect(access.permissions.settings).toBe(false);
      expect(access.permissions.finance).toBe(false);
      expect(access.isProjectManager).toBe(false);
    });

    it("whole_project keeps a member's own rights (a Team Lead keeps theirs)", () => {
      const lead = buildProjectAccess(ctx({ teamRole: TEAM_ROLE_NAMES.TEAM_LEAD, overrideLevel: "whole_project" }));
      expect(lead.permissions.settings).toBe(true);
    });

    it.each(["phases", "tasks"] as const)("%s gives a non-member phase-only rights", (level) => {
      const access = buildProjectAccess(ctx({ isProjectMember: false, overrideLevel: level }));
      expect(access.isProjectMember).toBe(false);
      expect(access.isPhaseOnly).toBe(true);
      expect(access.permissions.tasks).toBe(true);
      expect(access.permissions.files).toBe(false);
    });

    it.each(["phases", "tasks"] as const)("%s caps a Team Lead / Project Manager member to plain Member rights", (level) => {
      const lead = buildProjectAccess(ctx({ teamRole: TEAM_ROLE_NAMES.TEAM_LEAD, overrideLevel: level }));
      expect(lead.permissions.settings).toBe(false);
      expect(lead.permissions.members.add).toBe(false);
      expect(lead.permissions.tasks).toBe(true);
      const pm = buildProjectAccess(ctx({ accessLevel: "PROJECT_MANAGER", financeAccess: true, overrideLevel: level }));
      expect(pm.isProjectManager).toBe(false);
      expect(pm.permissions.finance).toBe(false);
      expect(pm.permissions.settings).toBe(false);
      // The permission scheme cannot lift the cap either.
      const granted = applyProjectRoleGrants(lead, [
        PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT,
        PROJECT_ROLE_PERMISSIONS.MANAGE_PROJECT_SETTINGS,
        PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT_FINANCE,
      ]);
      expect(granted.permissions.settings).toBe(false);
      expect(granted.permissions.finance).toBe(false);
    });

    it("none denies a member, a Team Lead member and a phase assignee", () => {
      for (const context of [
        ctx({ overrideLevel: "none" }),
        ctx({ teamRole: TEAM_ROLE_NAMES.TEAM_LEAD, overrideLevel: "none" }),
        ctx({ isProjectMember: false, isPhaseOnly: true, overrideLevel: "none" }),
      ]) {
        const access = buildProjectAccess(context);
        expect(access.isProjectMember).toBe(false);
        expect(access.isPhaseOnly).toBeFalsy();
        expect(access.permissions.tasks).toBe(false);
      }
    });

    it("never limits Owners/Admins", () => {
      for (const teamRole of [TEAM_ROLE_NAMES.OWNER, TEAM_ROLE_NAMES.ADMIN]) {
        const access = buildProjectAccess(ctx({ teamRole: teamRole as TeamRoleName, overrideLevel: "none" }));
        expect(access.permissions.settings).toBe(true);
        expect(access.overrideLevel).toBeNull();
      }
    });

    it("never lifts a guest above their guest rights", () => {
      const outside = buildProjectAccess(ctx({ isGuest: true, isProjectMember: false, overrideLevel: "whole_project" }));
      expect(outside.permissions.tasks).toBe(false);
      const member = buildProjectAccess(ctx({ isGuest: true, overrideLevel: "phases" }));
      expect(member.permissions.docs).toBe(false);
      expect(member.permissions.customColumns).toBe(false);
      expect(member.permissions.tasks).toBe(true);
    });

    it("no override keeps today's behaviour", () => {
      expect(buildProjectAccess(ctx({}))).toEqual(buildProjectAccess(ctx({ overrideLevel: null })));
      expect(buildProjectAccess(ctx({ isProjectMember: false, isPhaseOnly: true })).isPhaseOnly).toBe(true);
    });
  });

  describe("task scope (resolveAssigneeTaskScope rules)", () => {
    const row = (overrides: Partial<IAssigneeScopeRow>): IAssigneeScopeRow => ({
      team_member_id: MEMBER_TM,
      is_privileged_role: false,
      is_guest: false,
      is_project_manager: false,
      is_phase_only: false,
      assigned_phase_ids: [],
      override_level: null,
      ...overrides,
    });
    const lead = { id: "u", team_id: TEAM, role_name: "Team Lead" } as IPassportSession;
    const guest = { id: "u", team_id: TEAM, role_name: "Member", is_guest: true } as IPassportSession;

    it("whole_project lifts 'Show only assigned tasks to members'", () => {
      expect(assigneeScopeFromRow(row({ override_level: "whole_project" })).applyFilter).toBe(false);
    });

    it("phases scopes by phase for anyone (Team Lead, guest, Project Manager)", () => {
      for (const session of [lead, guest, undefined]) {
        const scope = assigneeScopeFromRow(
          row({ is_project_manager: true, is_phase_only: true, assigned_phase_ids: [PHASE_A], override_level: "phases" }),
          session
        );
        expect(scope).toEqual({ applyFilter: true, teamMemberId: MEMBER_TM, phaseIds: [PHASE_A] });
      }
    });

    it("tasks scopes by assignee + grants for anyone, whatever the project setting", () => {
      for (const session of [lead, guest, undefined]) {
        const scope = assigneeScopeFromRow(row({ is_privileged_role: true, override_level: "tasks" }), session);
        expect(scope).toEqual({ applyFilter: true, teamMemberId: MEMBER_TM });
      }
      expect(buildAssigneeVisibleTasksClause("t.id", 3)).toContain("project_access_task_grants");
      expect(buildAssigneeScopeReadonlyExpression("t.id", 3)).toContain("project_access_task_grants");
    });

    it("none shows no task", () => {
      expect(assigneeScopeFromRow(row({ override_level: "none" }), lead)).toEqual({
        applyFilter: true,
        teamMemberId: MEMBER_TM,
        phaseIds: [],
      });
    });

    it("Owner/Admin sessions are never scoped", () => {
      expect(assigneeScopeFromRow(row({ override_level: "none" }), ADMIN).applyFilter).toBe(false);
    });
  });

  describe("single task (task detail, deep links, sockets, edits)", () => {
    const row = (overrides: Partial<ITaskAccessRow>): ITaskAccessRow => ({
      team_member_id: MEMBER_TM,
      override_level: null,
      is_phase_only: false,
      in_assigned_phase: false,
      is_guest: false,
      is_privileged_role: false,
      is_project_manager: false,
      is_directly_assigned: false,
      is_task_granted: false,
      is_parent_of_visible_subtask: false,
      ...overrides,
    });

    it("none denies even the notification exception", () => {
      expect(taskViewFromRow(row({ override_level: "none", is_directly_assigned: true }), true)).toBe("denied");
      expect(taskEditFromRow(row({ override_level: "none", is_directly_assigned: true }), true)).toBe(false);
    });

    it("whole_project shows and lets them work on every task", () => {
      expect(taskViewFromRow(row({ override_level: "whole_project" }), false)).toBe("visible");
      expect(taskEditFromRow(row({ override_level: "whole_project" }), false)).toBe(true);
      expect(taskReadonlyFromRow(row({ override_level: "whole_project", is_parent_of_visible_subtask: true }), false)).toBe(false);
    });

    it("phases: their phases only, a Team Lead included", () => {
      expect(taskViewFromRow(row({ override_level: "phases", is_phase_only: true, in_assigned_phase: true }), true)).toBe("visible");
      expect(taskViewFromRow(row({ override_level: "phases", is_phase_only: true }), true)).toBe("hidden");
      expect(taskEditFromRow(row({ override_level: "phases", is_phase_only: true }), true)).toBe(false);
    });

    it("tasks: granted and assigned tasks are theirs, parents of visible subtasks are read-only", () => {
      expect(taskViewFromRow(row({ override_level: "tasks", is_task_granted: true }), true)).toBe("visible");
      expect(taskEditFromRow(row({ override_level: "tasks", is_task_granted: true }), true)).toBe(true);
      expect(taskViewFromRow(row({ override_level: "tasks", is_privileged_role: true }), true)).toBe("hidden");
      expect(taskViewFromRow(row({ override_level: "tasks", is_parent_of_visible_subtask: true }), false)).toBe("visible");
      expect(taskEditFromRow(row({ override_level: "tasks", is_parent_of_visible_subtask: true }), false)).toBe(false);
      expect(taskReadonlyFromRow(row({ override_level: "tasks", is_parent_of_visible_subtask: true }), false)).toBe(true);
    });

    it("no override: today's rules", () => {
      // Role-based, always on: a Team Lead / Member only sees their tasks and those of their phases.
      expect(taskViewFromRow(row({}), false)).toBe("hidden");
      expect(taskViewFromRow(row({}), true)).toBe("visible");
      expect(taskViewFromRow(row({ in_assigned_phase: true }), false)).toBe("visible");
      expect(taskViewFromRow(row({ is_project_manager: true }), false)).toBe("visible");
      expect(taskEditFromRow(row({ is_directly_assigned: true }), false)).toBe(true);
    });
  });

  describe("phase list / Phase grouping", () => {
    const user = { id: "u", team_id: TEAM, role_name: "Team Lead" } as IPassportSession;
    const row = (overrides: Partial<IPhaseVisibilityRow>): IPhaseVisibilityRow => ({
      team_member_id: MEMBER_TM,
      role_name: "Team Lead",
      is_exempt: false,
      override_level: null,
      ...overrides,
    });

    it("whole_project shows every phase to a Team Lead", () => {
      expect(phaseVisibilityFromRow(user, row({ override_level: "whole_project" }), null, ["x"])).toEqual({ restricted: false });
    });

    it("phases shows exactly their phases, even to a Project Manager or guest", () => {
      expect(phaseVisibilityFromRow(user, row({ is_exempt: true, override_level: "phases" }), [PHASE_B], [])).toEqual({
        restricted: true,
        memberIds: [],
        phaseIds: [PHASE_B],
      });
    });

    it("tasks shows the phases holding their assigned or granted tasks", () => {
      const visibility = phaseVisibilityFromRow(user, row({ override_level: "tasks" }), null, ["report"]);
      expect(visibility).toEqual({ restricted: true, memberIds: [MEMBER_TM], includeGrants: true });
      expect(buildPhaseVisibilityFilter(visibility, "pp.id", "$2").clause).toContain("project_access_task_grants");
    });

    it("a Team Lead assigned to phases sees those phases plus the phases of their and their team's tasks", () => {
      expect(phaseVisibilityFromRow(user, row({ assigned_phase_ids: [PHASE_B] }), null, ["report"])).toEqual({
        restricted: true,
        memberIds: [MEMBER_TM, "report"],
      });
    });

    it("a Team Lead assigned to no phase keeps the task-based rule", () => {
      expect(phaseVisibilityFromRow(user, row({ assigned_phase_ids: [] }), null, ["report"])).toEqual({
        restricted: true,
        memberIds: [MEMBER_TM, "report"],
      });
    });

    it("a Project Manager who is a Team Lead is not limited to the phases they are assigned to", () => {
      expect(phaseVisibilityFromRow(user, row({ is_exempt: true, assigned_phase_ids: [PHASE_B] }), null, [])).toEqual({ restricted: false });
    });

    it("none shows no phase", () => {
      expect(phaseVisibilityFromRow(user, row({ override_level: "none" }), null, [])).toEqual({
        restricted: true,
        memberIds: [],
        phaseIds: [],
      });
    });
  });

  describe("phase-only access row", () => {
    it("a 'phases' override is phase-scoped even before any phase is chosen", () => {
      expect(phaseOnlyAccessFromRow({ team_member_id: MEMBER_TM, phase_ids: [], override_level: "phases" })).toEqual({
        teamMemberId: MEMBER_TM,
        phaseIds: [],
        overrideLevel: "phases",
      });
    });

    it("other overrides turn phase-only access off", () => {
      expect(phaseOnlyAccessFromRow({ team_member_id: MEMBER_TM, phase_ids: [PHASE_A], override_level: "tasks" })).toBeNull();
      expect(phaseOnlyAccessFromRow({ team_member_id: MEMBER_TM, phase_ids: [PHASE_A] })).toEqual({
        teamMemberId: MEMBER_TM,
        phaseIds: [PHASE_A],
      });
    });
  });

  describe("Access Overview classification", () => {
    const scope = { applyFilter: false, teamMemberId: MEMBER_TM };
    const unrestricted = { restricted: false } as const;

    it("tasks override → Tasks (selected tasks)", () => {
      const access = applyProjectRoleGrants(buildProjectAccess(ctx({ isProjectMember: false, overrideLevel: "tasks" })), VIEW_ALL);
      const result = classifyProjectAccess(access, { applyFilter: true, teamMemberId: MEMBER_TM }, unrestricted);
      expect(result).toMatchObject({ kind: PROJECT_ACCESS_KINDS.SELECTED_TASKS, level: ACCESS_LEVELS.TASKS });
    });

    it("restrict_tasks_to_assignee, added only through a task (Member or Team Lead) → Tasks (their assigned tasks)", () => {
      const restricted = { applyFilter: true, teamMemberId: MEMBER_TM, includeAssignedPhases: true };
      const lead = applyProjectRoleGrants(buildProjectAccess(ctx({ teamRole: TEAM_ROLE_NAMES.TEAM_LEAD as TeamRoleName })), VIEW_ALL);
      expect(classifyProjectAccess(lead, restricted, unrestricted)).toMatchObject({
        kind: PROJECT_ACCESS_KINDS.MEMBER_ASSIGNED_TASKS,
        level: ACCESS_LEVELS.TASKS,
      });
      const member = applyProjectRoleGrants(buildProjectAccess(ctx({})), VIEW_ALL);
      expect(classifyProjectAccess(member, restricted, unrestricted)).toMatchObject({
        kind: PROJECT_ACCESS_KINDS.MEMBER_ASSIGNED_TASKS,
        level: ACCESS_LEVELS.TASKS,
      });
    });

    it("restrict_tasks_to_assignee on a project assignee (no filter) → whole project", () => {
      const member = applyProjectRoleGrants(buildProjectAccess(ctx({})), VIEW_ALL);
      expect(classifyProjectAccess(member, { applyFilter: false, teamMemberId: MEMBER_TM }, unrestricted)).toMatchObject({
        kind: PROJECT_ACCESS_KINDS.MEMBER_WHOLE_PROJECT,
        level: ACCESS_LEVELS.WHOLE_PROJECT,
      });
    });

    it("phases override on a member → Phases with their phases", () => {
      const access = buildProjectAccess(ctx({ isPhaseOnly: true, overrideLevel: "phases" }));
      const result = classifyProjectAccess(access, { applyFilter: true, teamMemberId: MEMBER_TM, phaseIds: [PHASE_A] }, unrestricted);
      expect(result).toMatchObject({ kind: PROJECT_ACCESS_KINDS.PHASE_ONLY, level: ACCESS_LEVELS.PHASES, phaseIds: [PHASE_A] });
    });

    it("none override → hidden", () => {
      const access = buildProjectAccess(ctx({ overrideLevel: "none" }));
      expect(classifyProjectAccess(access, scope, unrestricted)).toMatchObject({ kind: PROJECT_ACCESS_KINDS.NO_ACCESS, level: null });
    });

    it("whole_project override on a non-member → Member: whole project", () => {
      const access = buildProjectAccess(ctx({ isProjectMember: false, overrideLevel: "whole_project" }));
      expect(classifyProjectAccess(access, scope, unrestricted)).toMatchObject({
        kind: PROJECT_ACCESS_KINDS.MEMBER_WHOLE_PROJECT,
        level: ACCESS_LEVELS.WHOLE_PROJECT,
      });
    });
  });

  describe("admin API", () => {
    const run = async (
      method: "getProjectAccess" | "setProjectAccess" | "resetProjectAccess" | "searchTasks" | "searchProjects",
      options: { user?: IPassportSession; viewAsActor?: IPassportSession; params?: Record<string, string>; body?: Record<string, unknown> }
    ) => {
      const req = createMockRequest({ user: options.user ?? ADMIN, params: options.params ?? {}, body: options.body ?? {} });
      req.viewAsActor = options.viewAsActor;
      const res = createMockResponse();
      let passed = false;
      accessOverviewAdminValidator(req, res, () => { passed = true; });
      if (passed) await AccessOverviewController[method](req, res);
      return res;
    };
    const params = { teamMemberId: MEMBER_TM, projectId: PROJECT };

    it.each([
      ["a Team Lead", { id: "u", team_id: TEAM, role_name: "Team Lead" }],
      ["a Member", { id: "u", team_id: TEAM, role_name: "Member" }],
      ["a guest", { id: "u", team_id: TEAM, role_name: "Member", is_guest: true }],
    ])("returns 403 to %s", async (_label, user) => {
      for (const method of ["getProjectAccess", "setProjectAccess", "resetProjectAccess", "searchTasks", "searchProjects"] as const) {
        const res = await run(method, { user: user as IPassportSession, params, body: { level: "none" } });
        expect(res.statusCode).toBe(403);
      }
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("returns 403 while the admin is viewing as someone", async () => {
      const res = await run("setProjectAccess", {
        user: { id: "m", team_id: TEAM, role_name: "Member" } as IPassportSession,
        viewAsActor: ADMIN,
        params,
        body: { level: "none" },
      });
      expect(res.statusCode).toBe(403);
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("rejects an invalid level, ids and lists before touching the database", async () => {
      for (const body of [
        { level: "everything" },
        { level: "phases", phase_ids: "x" },
        { level: "phases", phase_ids: ["not-a-uuid"] },
        { level: "tasks", task_ids: [1] },
      ]) {
        const res = await run("setProjectAccess", { params, body });
        expect(res.statusCode).toBe(400);
      }
      expect((await run("getProjectAccess", { params: { teamMemberId: "x", projectId: PROJECT } })).statusCode).toBe(400);
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("returns 404 for a person or project outside the admin's team", async () => {
      mockedQuery.mockResolvedValue(createQueryResult([]));
      const res = await run("getProjectAccess", { params });
      expect(res.statusCode).toBe(404);
      // Every lookup is limited to the admin's current team.
      expect(mockedQuery.mock.calls.every(([, values]) => (values as unknown[]).includes(TEAM))).toBe(true);
    });

    it("refuses phases of another project (400) without writing anything", async () => {
      mockedQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM team_members tm")) {
          return createQueryResult([{ team_member_id: MEMBER_TM, user_id: "u4", name: "Mona", email: "m@x", role_name: "Member", is_owner: false, is_admin: false, is_guest_flag: false }]);
        }
        if (sql.includes("FROM projects")) return createQueryResult([{ id: PROJECT, name: "P", key: "P", color_code: null, phase_assignees_enabled: true }]);
        if (sql.includes("FROM project_members")) return createQueryResult([{ "?column?": 1 }]);
        if (sql.includes("FROM project_phases")) return createQueryResult([{ total: 0 }]);
        throw new Error(`unexpected ${sql.slice(0, 80)}`);
      });
      const res = await run("setProjectAccess", { params, body: { level: "phases", phase_ids: [PHASE_A] } });
      expect(res.statusCode).toBe(400);
      expect(mockedConnect).not.toHaveBeenCalled();
      expect(logAuditEvent).not.toHaveBeenCalled();
    });

    it("refuses to edit an Owner/Admin (400)", async () => {
      mockedQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM team_members tm")) {
          return createQueryResult([{ team_member_id: MEMBER_TM, user_id: "u4", name: "Boss", email: "b@x", role_name: "Admin", is_owner: false, is_admin: true, is_guest_flag: false }]);
        }
        if (sql.includes("FROM projects")) return createQueryResult([{ id: PROJECT, name: "P", key: "P", color_code: null, phase_assignees_enabled: true }]);
        return createQueryResult([]);
      });
      const res = await run("setProjectAccess", { params, body: { level: "none" } });
      expect(res.statusCode).toBe(400);
      expect(mockedConnect).not.toHaveBeenCalled();
    });

    it("parses the body: grants only for their level, unique ids", () => {
      expect(parseOverrideInput({ level: "tasks", task_ids: [TASK, TASK], phase_ids: [PHASE_A] })).toEqual({
        level: "tasks",
        taskIds: [TASK],
        phaseIds: [],
      });
      expect(parseOverrideInput({ level: "none", task_ids: [TASK] })).toEqual({ level: "none", taskIds: [], phaseIds: [] });
      expect(() => parseOverrideInput(null)).toThrow(AccessOverrideError);
    });
  });
});
