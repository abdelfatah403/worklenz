/**
 * Phase-only access: someone who is not a project member but is assigned to phases of the project
 * sees only those phases' tasks, with Member-level work rights and no project management.
 * A project member (e.g. a Team Lead added through Settings > Team Leads) keeps the whole project.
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
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import TaskPhasesController from "../controllers/task-phases-controller";
import verifyProjectAccess from "../middlewares/verify-project-access";
import {
  buildAssigneeScopeFilter,
  canUserEditTask,
  canUserViewTask,
  getUsersWhoCanViewTask,
  isAssigneeScopeReadonlyForTask,
  resolveAssigneeTaskScope,
} from "../shared/assignee-task-scope";
import {
  buildAssignedPhaseIdsSql,
  buildIsPhaseOnlyAssigneeSql,
  buildTaskInPhasesClause,
  buildUserIsPhaseOnlyAssigneeSql,
  resolvePhaseOnlyAccess,
} from "../shared/phase-only-access";
import { buildProjectAccess } from "../shared/project-access";
import { IProjectMembershipContext } from "../shared/project-access.types";
import {
  getProjectRoleContext,
  getProjectRoleContextForTask,
  getProjectRolePermissionFlags,
} from "../shared/project-role-permissions";
import { TEAM_ROLE_NAMES } from "../shared/team-permissions";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedConnect = db.connect as jest.Mock;

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const TASK_ID = "33333333-3333-4333-8333-333333333333";
const TEAM_MEMBER_ID = "44444444-4444-4444-8444-444444444444";
const PHASE_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_MEMBER_ID = "66666666-6666-4666-8666-666666666666";
const TEAM_ID = "77777777-7777-4777-8777-777777777777";

const teamLeadSession = (): IPassportSession =>
  ({
    id: USER_ID,
    team_id: TEAM_ID,
    team_member_id: TEAM_MEMBER_ID,
    owner: false,
    is_admin: false,
    role_name: "Team Lead",
    is_guest: false,
  }) as IPassportSession;

const ctx = (overrides: Partial<IProjectMembershipContext> = {}): IProjectMembershipContext => ({
  teamRole: TEAM_ROLE_NAMES.TEAM_LEAD,
  isGuest: false,
  isActive: true,
  accessLevel: null,
  financeAccess: false,
  canCreateProjectsFromTemplates: false,
  isProjectMember: false,
  isPhaseOnly: false,
  ...overrides,
});

beforeEach(() => {
  mockedQuery.mockReset();
  mockedConnect.mockReset();
});

describe("SQL fragments", () => {
  it("qualifies only active, non-guest, non-Owner/Admin team members who are not project members", () => {
    const sql = buildIsPhaseOnlyAssigneeSql("p.id", "tm", "r");
    expect(sql).toContain("COALESCE(tm.active, FALSE) = TRUE");
    expect(sql).toContain("COALESCE(tm.is_guest, FALSE) = FALSE");
    expect(sql).toContain("NOT IN ('Owner', 'Admin')");
    expect(sql).toContain("COALESCE(r.owner, FALSE) = FALSE");
    expect(sql).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM project_members/);
    expect(sql).toContain("project_phase_assignees");
  });

  it("reads both the junction table and the legacy default assignee, only when phase assignees are on", () => {
    const sql = buildAssignedPhaseIdsSql("p.id", "tm.id");
    expect(sql).toContain("pp_pa.default_assignee_id = tm.id");
    expect(sql).toContain("ppa_pa.team_member_id = tm.id");
    expect(sql).toContain("p_pa.phase_assignees_enabled IS TRUE");
  });

  it("matches a task by its own phase or by the phase of any task above it (nested subtasks)", () => {
    const clause = buildTaskInPhasesClause("t.id", "$3");
    expect(clause).toContain("tp_ps.task_id = t.id");
    expect(clause).toContain("WITH RECURSIVE tpl_line_ps");
    expect(clause).toContain("tpl_p_ps.id = tpl_line_ps.parent_task_id");
    expect(clause).toContain("ANY($3::UUID[])");
  });

  it("builds a self-contained project-list predicate for the user and team", () => {
    const sql = buildUserIsPhaseOnlyAssigneeSql("projects.id", "$2", "$1");
    expect(sql).toContain("tm_po.user_id = $2");
    expect(sql).toContain("tm_po.team_id = $1");
  });
});

describe("resolvePhaseOnlyAccess", () => {
  it("returns the assigned phases of a non-member phase assignee", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([{ team_member_id: TEAM_MEMBER_ID, phase_ids: [PHASE_ID] }])
    );
    await expect(resolvePhaseOnlyAccess(USER_ID, PROJECT_ID)).resolves.toEqual({
      teamMemberId: TEAM_MEMBER_ID,
      phaseIds: [PHASE_ID],
    });
    expect(mockedQuery).toHaveBeenCalledWith(expect.stringContaining("t.user_id <> $1::UUID"), [
      USER_ID,
      PROJECT_ID,
    ]);
  });

  it("returns null for a project member, a non-assignee or anyone the SQL rules out", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    await expect(resolvePhaseOnlyAccess(USER_ID, PROJECT_ID)).resolves.toBeNull();
  });
});

describe("buildProjectAccess", () => {
  it("gives a non-member phase assignee task access and nothing to manage", () => {
    const access = buildProjectAccess(ctx({ isPhaseOnly: true }));
    expect(access.isPhaseOnly).toBe(true);
    expect(access.isProjectMember).toBe(false);
    expect(access.permissions.tasks).toBe(true);
    expect(access.permissions.roadmap).toBe(true);
    expect(access.permissions.settings).toBe(false);
    expect(access.permissions.phases).toBe(false);
    expect(access.permissions.statuses).toBe(false);
    expect(access.permissions.customColumns).toBe(false);
    expect(access.permissions.members).toEqual({
      add: false,
      removeMember: false,
      changeMemberRole: false,
    });
    expect(access.permissions.finance).toBe(false);
    expect(access.permissions.insights).toBe(false);
    expect(access.permissions.files).toBe(false);
    expect(access.permissions.updates).toBe(false);
    expect(access.permissions.docs).toBe(false);
    expect(access.permissions.workload).toBe(false);
    expect(access.permissions.archive).toBe(false);
  });

  it("leaves a Team Lead who is a project member with the whole project (unchanged)", () => {
    const access = buildProjectAccess(ctx({ isProjectMember: true, isPhaseOnly: false }));
    expect(access.isPhaseOnly).toBeUndefined();
    expect(access.permissions.settings).toBe(true);
    expect(access.permissions.phases).toBe(true);
    expect(access.permissions.insights).toBe(true);
  });

  it("denies a non-member who is not assigned to any phase", () => {
    const access = buildProjectAccess(ctx());
    expect(access.permissions.tasks).toBe(false);
    expect(access.isPhaseOnly).toBeUndefined();
  });

  it("never gives phase-only access to a guest", () => {
    const access = buildProjectAccess(
      ctx({ teamRole: TEAM_ROLE_NAMES.MEMBER, isGuest: true, isPhaseOnly: true })
    );
    expect(access.permissions.tasks).toBe(false);
    expect(access.isPhaseOnly).toBeUndefined();
  });
});

describe("assignee task scope — phase-only", () => {
  it("filters by the assigned phases for a non-member phase assignee (Team Lead session included)", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([
        {
          restrict_on: false,
          team_member_id: TEAM_MEMBER_ID,
          is_privileged_role: true,
          is_guest: false,
          is_project_manager: false,
          is_phase_only: true,
          assigned_phase_ids: [PHASE_ID],
        },
      ])
    );

    const scope = await resolveAssigneeTaskScope(USER_ID, PROJECT_ID, teamLeadSession());
    expect(scope).toEqual({ applyFilter: true, teamMemberId: TEAM_MEMBER_ID, phaseIds: [PHASE_ID] });

    const filter = buildAssigneeScopeFilter(scope, "t.id", 3);
    expect(filter.clause).toContain("ANY($3::UUID[])");
    expect(filter.clause).toContain("task_phase");
    expect(filter.params).toEqual([[PHASE_ID]]);
  });

  it("does not filter a Team Lead who is a project member (unchanged)", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([
        {
          restrict_on: true,
          team_member_id: TEAM_MEMBER_ID,
          is_privileged_role: true,
          is_guest: false,
          is_project_manager: false,
          is_phase_only: false,
          assigned_phase_ids: [PHASE_ID],
        },
      ])
    );
    const scope = await resolveAssigneeTaskScope(USER_ID, PROJECT_ID, teamLeadSession());
    expect(scope.applyFilter).toBe(false);
    expect(scope.phaseIds).toBeUndefined();
  });

  it("hides every task when the phase list is empty", () => {
    expect(
      buildAssigneeScopeFilter({ applyFilter: true, teamMemberId: TEAM_MEMBER_ID, phaseIds: [] }, "t.id", 2)
    ).toEqual({ clause: "1 = 0", params: [] });
  });

  const taskRow = (overrides: Record<string, unknown>) => ({
    id: TASK_ID,
    restrict_on: false,
    team_member_id: TEAM_MEMBER_ID,
    is_guest: false,
    is_privileged_role: true,
    is_project_manager: false,
    is_visible: false,
    is_directly_assigned: false,
    is_parent_of_assigned_subtask: false,
    ...overrides,
  });

  it("lets a phase-only assignee view and edit a task of their phase", async () => {
    const row = taskRow({ is_phase_only: true, in_assigned_phase: true });
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([row]))
      .mockResolvedValueOnce(createQueryResult([row]))
      .mockResolvedValueOnce(createQueryResult([row]));
    const user = teamLeadSession();
    expect(await canUserViewTask(USER_ID, TASK_ID, user)).toBe(true);
    expect(await canUserEditTask(USER_ID, TASK_ID, user)).toBe(true);
    expect(await isAssigneeScopeReadonlyForTask(USER_ID, TASK_ID, user)).toBe(false);
  });

  it("denies a phase-only assignee a task outside their phases, even as a Team Lead", async () => {
    const row = taskRow({ is_phase_only: true, in_assigned_phase: false });
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([row]))
      .mockResolvedValueOnce(createQueryResult([row]));
    const user = teamLeadSession();
    expect(await canUserViewTask(USER_ID, TASK_ID, user)).toBe(false);
    expect(await canUserEditTask(USER_ID, TASK_ID, user)).toBe(false);
  });

  it("keeps a project-member Team Lead on every task", async () => {
    const row = taskRow({ is_phase_only: false, in_assigned_phase: false, restrict_on: true });
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([row]))
      .mockResolvedValueOnce(createQueryResult([row]));
    const user = teamLeadSession();
    expect(await canUserViewTask(USER_ID, TASK_ID, user)).toBe(true);
    expect(await canUserEditTask(USER_ID, TASK_ID, user)).toBe(true);
  });

  it("sends socket task payloads only to phase-only viewers whose phase holds the task", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([
        { user_id: "u-in", is_phase_only: true, in_assigned_phase: true },
        { user_id: "u-out", is_phase_only: true, in_assigned_phase: false },
        // A Member who is not phase-only is scoped to their tasks and phases like everyone else.
        { user_id: "u-member", is_phase_only: false, in_assigned_phase: false },
        { user_id: "u-pm", is_phase_only: false, in_assigned_phase: false, is_project_manager: true },
      ])
    );
    const viewers = await getUsersWhoCanViewTask(["u-in", "u-out", "u-member", "u-pm"], TASK_ID);
    expect([...viewers].sort()).toEqual(["u-in", "u-pm"]);
  });
});

describe("project role context — phase-only", () => {
  const roleRow = (overrides: Record<string, unknown> = {}) => ({
    team_id: TEAM_ID,
    project_id: PROJECT_ID,
    role_name: "Team Lead",
    owner: false,
    is_team_guest: false,
    is_project_member: false,
    is_project_guest: false,
    is_project_manager: false,
    is_phase_only: true,
    assigned_roles: [],
    assigned_scheme_id: null,
    ...overrides,
  });

  it("treats a phase-only Team Lead as a plain Member who is not a project member", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([roleRow()]));
    await expect(getProjectRoleContext(USER_ID, PROJECT_ID)).resolves.toEqual(
      expect.objectContaining({
        roleName: TEAM_ROLE_NAMES.MEMBER,
        isProjectMember: false,
        isPhaseOnly: true,
        assignedRoles: [],
      })
    );
  });

  it("makes them a project Member on a task of their phase", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([roleRow()]))
      .mockResolvedValueOnce(createQueryResult([{ in_phase: true }]));
    await expect(getProjectRoleContextForTask(USER_ID, TASK_ID)).resolves.toEqual(
      expect.objectContaining({ roleName: TEAM_ROLE_NAMES.MEMBER, isProjectMember: true })
    );
  });

  it("gives them no context at all on a task outside their phases", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([roleRow()]))
      .mockResolvedValueOnce(createQueryResult([{ in_phase: false }]))
      .mockResolvedValueOnce(createQueryResult([{ managed: false }]));
    await expect(getProjectRoleContextForTask(USER_ID, TASK_ID)).resolves.toBeNull();
  });

  it("keeps the Team Lead context of a project member (unchanged)", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([roleRow({ is_project_member: true, is_phase_only: false })])
    );
    await expect(getProjectRoleContextForTask(USER_ID, TASK_ID)).resolves.toEqual(
      expect.objectContaining({ roleName: TEAM_ROLE_NAMES.TEAM_LEAD, isProjectMember: true })
    );
  });

  it("gives no task creation to a phase-only assignee with no phase to create in", async () => {
    mockedQuery.mockResolvedValue(createQueryResult([]));
    mockedQuery.mockResolvedValueOnce(createQueryResult([roleRow()]));
    const flags = await getProjectRolePermissionFlags(USER_ID, PROJECT_ID);
    expect(flags.create_tasks).toBe(false);
  });
});

describe("verifyProjectAccess — phase-only opt-in", () => {
  const request = () =>
    createMockRequest({
      user: { id: USER_ID, team_id: TEAM_ID },
      params: { id: PROJECT_ID },
    });

  /** Active membership, project in the team, VIEW_PROJECT granted (role context row), no admin role, not a member. */
  const queueUntilMembershipCheck = () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ "?column?": 1 }])) // active team membership
      .mockResolvedValueOnce(createQueryResult([{ team_id: TEAM_ID }])) // project team
      .mockResolvedValueOnce(
        createQueryResult([
          {
            team_id: TEAM_ID,
            project_id: PROJECT_ID,
            role_name: "Team Lead",
            owner: false,
            is_team_guest: false,
            is_project_member: false,
            is_project_guest: false,
            is_project_manager: false,
            is_phase_only: true,
            assigned_roles: [],
            assigned_scheme_id: null,
          },
        ])
      ) // role context (VIEW_PROJECT)
      .mockResolvedValueOnce(createQueryResult([{ permission: "View project", granted: true }])) // scheme grants
      .mockResolvedValueOnce(createQueryResult([])) // legacy admin role
      .mockResolvedValueOnce(createQueryResult([])); // project member
  };

  it("lets a phase-only assignee into a route that opts in", async () => {
    queueUntilMembershipCheck();
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([{ team_member_id: TEAM_MEMBER_ID, phase_ids: [PHASE_ID] }])
    );
    mockedQuery.mockResolvedValue(createQueryResult([]));
    const res = createMockResponse();
    const next = jest.fn();
    await verifyProjectAccess("params", "id", { allowPhaseOnly: true })(request(), res, next);
    expect(res.statusCode).toBe(200);
    expect(next).toHaveBeenCalled();
  });

  it("refuses a phase-only assignee on a route that does not opt in", async () => {
    queueUntilMembershipCheck();
    mockedQuery.mockResolvedValue(createQueryResult([]));
    const res = createMockResponse();
    const next = jest.fn();
    await verifyProjectAccess("params", "id")(request(), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("refuses a non-member who is not assigned to any phase, even where phase-only is allowed", async () => {
    queueUntilMembershipCheck();
    mockedQuery.mockResolvedValueOnce(createQueryResult([])); // no phase-only access
    mockedQuery.mockResolvedValue(createQueryResult([]));
    const res = createMockResponse();
    const next = jest.fn();
    await verifyProjectAccess("params", "id", { allowPhaseOnly: true })(request(), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });
});

describe("TaskPhasesController.updateDefaultAssignee", () => {
  const makeRequest = (ids: string[]): IWorkLenzRequest =>
    ({
      params: { id: PHASE_ID },
      query: { id: PROJECT_ID },
      body: { default_assignee_ids: ids },
      user: { id: USER_ID, team_id: TEAM_ID },
    }) as unknown as IWorkLenzRequest;

  const makeResponse = () => createMockResponse();

  const mockTransaction = () => {
    const client = {
      query: jest.fn().mockResolvedValue(createQueryResult([])),
      release: jest.fn(),
    };
    client.query.mockImplementation((sql: string) =>
      Promise.resolve(
        createQueryResult(
          sql.includes("UPDATE project_phases")
            ? [{ id: PHASE_ID, color_code: "#fbc84c", default_assignee_ids: [] }]
            : []
        )
      )
    );
    mockedConnect.mockResolvedValue(client);
    return client;
  };

  const insertedIds = (client: { query: jest.Mock }) =>
    client.query.mock.calls
      .filter(([sql]: [string]) => sql.includes("INSERT INTO project_phase_assignees"))
      .map(([, params]: [string, string[]]) => params[1]);

  it("accepts an active, non-guest team member who is not a project member and adds them to the project", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ id: PHASE_ID, team_id: TEAM_ID }]))
      .mockResolvedValueOnce(
        createQueryResult([{ team_member_id: TEAM_MEMBER_ID, is_eligible: true, is_current: false }])
      );
    const client = mockTransaction();
    client.query.mockImplementation((sql: string) =>
      Promise.resolve(
        createQueryResult(
          sql.includes("UPDATE project_phases")
            ? [{ id: PHASE_ID, color_code: "#fbc84c", default_assignee_ids: [] }]
            : sql.includes("create_project_member")
              ? [{ res: { id: "pm-row-1" } }]
              : []
        )
      )
    );
    const res = makeResponse();

    await TaskPhasesController.updateDefaultAssignee(
      makeRequest([TEAM_MEMBER_ID]),
      res as unknown as IWorkLenzResponse
    );

    expect(res.statusCode).toBe(200);
    expect(insertedIds(client)).toEqual([TEAM_MEMBER_ID]);
    // Not a project member yet: becomes one (a MEMBER flagged like a task-assignment member).
    const created = client.query.mock.calls.filter(([sql]: [string]) => sql.includes("create_project_member"));
    expect(created).toHaveLength(1);
    expect(JSON.parse(created[0][1][0])).toEqual({
      team_member_id: TEAM_MEMBER_ID,
      team_id: TEAM_ID,
      project_id: PROJECT_ID,
      user_id: USER_ID,
      access_level: "MEMBER",
    });
    expect(
      client.query.mock.calls.some(([sql]: [string]) => sql.includes("SET added_via_task_assignment = TRUE"))
    ).toBe(true);
    // Validated against the project's team, not its members
    expect(mockedQuery.mock.calls[1][0]).toContain("tm.team_id = $1");
    expect(mockedQuery.mock.calls[1][1]).toEqual([TEAM_ID, [TEAM_MEMBER_ID], PHASE_ID]);
  });

  it("rejects a guest (or an inactive or unknown member) who is not already on the phase", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ id: PHASE_ID, team_id: TEAM_ID }]))
      .mockResolvedValueOnce(
        createQueryResult([{ team_member_id: TEAM_MEMBER_ID, is_eligible: false, is_current: false }])
      );
    const res = makeResponse();

    await TaskPhasesController.updateDefaultAssignee(
      makeRequest([TEAM_MEMBER_ID]),
      res as unknown as IWorkLenzResponse
    );

    expect(res.statusCode).toBe(400);
    expect(mockedConnect).not.toHaveBeenCalled();
  });

  it("rejects a member of another team", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ id: PHASE_ID, team_id: TEAM_ID }]))
      .mockResolvedValueOnce(createQueryResult([]));
    const res = makeResponse();

    await TaskPhasesController.updateDefaultAssignee(
      makeRequest([OTHER_MEMBER_ID]),
      res as unknown as IWorkLenzResponse
    );

    expect(res.statusCode).toBe(400);
  });

  it("drops a stale assignee who no longer qualifies instead of failing the save", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ id: PHASE_ID, team_id: TEAM_ID }]))
      .mockResolvedValueOnce(
        createQueryResult([
          { team_member_id: OTHER_MEMBER_ID, is_eligible: false, is_current: true },
          { team_member_id: TEAM_MEMBER_ID, is_eligible: true, is_current: false },
        ])
      );
    const client = mockTransaction();
    const res = makeResponse();

    await TaskPhasesController.updateDefaultAssignee(
      makeRequest([OTHER_MEMBER_ID, TEAM_MEMBER_ID]),
      res as unknown as IWorkLenzResponse
    );

    expect(res.statusCode).toBe(200);
    expect(insertedIds(client)).toEqual([TEAM_MEMBER_ID]);
  });

  it("still refuses when phase assignees are off for the project", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    const res = makeResponse();

    await TaskPhasesController.updateDefaultAssignee(
      makeRequest([TEAM_MEMBER_ID]),
      res as unknown as IWorkLenzResponse
    );

    expect(res.statusCode).toBe(400);
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringContaining("p.phase_assignees_enabled IS TRUE"),
      [PHASE_ID, PROJECT_ID]
    );
  });

  it("rejects an id that is not a UUID", async () => {
    const res = makeResponse();
    await TaskPhasesController.updateDefaultAssignee(
      makeRequest(["not-a-uuid"]),
      res as unknown as IWorkLenzResponse
    );
    expect(res.statusCode).toBe(400);
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});
