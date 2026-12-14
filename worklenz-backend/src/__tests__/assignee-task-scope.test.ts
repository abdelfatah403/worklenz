/**
 * TVR-19 — Permission matrix for `restrict_tasks_to_assignee`.
 *
 * Covers acceptance criteria:
 *   roles  ×  Owner | Admin | Team Lead | Member | Guest (| Project Manager)
 *   views  ×  List | Board | Roadmap | Calendar | search  (shared filter contract)
 *   states ×  assigned | unassigned | subtask-only parent | multi-assignee
 *
 * True browser e2e is not in this repo; these tests lock the server-side helper
 * every in-scope view calls (TasksControllerV2, GanttController, HomePage /
 * Calendar, tasks quick-search).
 */

jest.unmock("../shared/assignee-task-scope");
jest.unmock("../shared/team-permissions");

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
  },
}));

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import {
  ASSIGNEE_SCOPE_EXCLUDED_SURFACES,
  buildAssigneeScopeFilter,
  buildAssigneeScopeReadonlyExpression,
  buildAssigneeVisibleTasksClause,
  buildMultiProjectAssigneeScopeClause,
  canUserAccessTaskDetail,
  canUserEditTask,
  canUserViewTask,
  isAssigneeScopeReadonlyForTask,
  isAssigneeScopeSessionExempt,
  resolveAssigneeTaskScope,
  assigneeScopeFromRow,
  buildAssigneeScopeColumnsSql,
  buildTaskAccessColumnsSql,
  IAssigneeScopeRow,
  ITaskAccessRow,
  taskEditFromRow,
  taskReadonlyFromRow,
  taskViewFromRow,
} from "../shared/assignee-task-scope";
import { buildMemberVisibleTasksSql } from "../shared/project-access-overrides";

const mockedDb = db as jest.Mocked<typeof db>;

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const TASK_ID = "33333333-3333-4333-8333-333333333333";
const TEAM_MEMBER_ID = "44444444-4444-4444-8444-444444444444";

const mockQueryResult = (rows: Record<string, unknown>[]) =>
  ({
    rows,
    rowCount: rows.length,
    command: "",
    oid: 0,
    fields: [],
  }) as any;

const session = (
  overrides: Partial<IPassportSession> = {}
): IPassportSession =>
  ({
    id: USER_ID,
    team_member_id: TEAM_MEMBER_ID,
    owner: false,
    is_admin: false,
    role_name: "Member",
    is_guest: false,
    ...overrides,
  }) as IPassportSession;

describe("TVR-19 assignee-scope permission matrix", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("role matrix — session exemption (TVR-17)", () => {
    it.each([
      ["Owner", session({ owner: true, role_name: "Owner" }), true],
      ["Admin", session({ is_admin: true, role_name: "Admin" }), true],
      // A Team Lead is not exempt from the session alone: the DB decides if they are assigned to the project.
      ["Team Lead", session({ role_name: "Team Lead" }), false],
      ["Guest", session({ is_guest: true, role_name: "Member" }), true],
      ["Member", session({ role_name: "Member" }), false],
    ] as const)("%s → sessionExempt=%s", (_label, user, expected) => {
      expect(isAssigneeScopeSessionExempt(user)).toBe(expected);
    });

    it("does not exempt a Team Lead whatever the role_name casing", () => {
      expect(
        isAssigneeScopeSessionExempt(session({ role_name: "team lead" }))
      ).toBe(false);
    });
  });

  describe("role matrix — resolveAssigneeTaskScope when setting ON", () => {
    it("Owner/Admin never apply filter (session short-circuit)", async () => {
      const roles = [
        session({ owner: true, role_name: "Owner" }),
        session({ is_admin: true, role_name: "Admin" }),
      ];

      for (const user of roles) {
        const scope = await resolveAssigneeTaskScope(USER_ID, PROJECT_ID, user);
        expect(scope.applyFilter).toBe(false);
        expect(mockedDb.query).not.toHaveBeenCalled();
        mockedDb.query.mockClear();
      }
    });

    it("Guest never applies the filter without an access override (checked in the DB: an override may limit them)", async () => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: false,
            is_guest: true,
            is_project_manager: false,
            is_phase_only: false,
            assigned_phase_ids: [],
            override_level: null,
          },
        ])
      );
      const scope = await resolveAssigneeTaskScope(USER_ID, PROJECT_ID, session({ is_guest: true }));
      expect(scope.applyFilter).toBe(false);
      expect(mockedDb.query).toHaveBeenCalledTimes(1);
    });

    it("Team Lead who is a project member never applies the filter (checked in the DB for phase-only access)", async () => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: true,
            is_guest: false,
            is_project_manager: false,
            is_phase_only: false,
            assigned_phase_ids: [],
          },
        ])
      );

      const scope = await resolveAssigneeTaskScope(
        USER_ID,
        PROJECT_ID,
        session({ role_name: "Team Lead" })
      );
      expect(scope.applyFilter).toBe(false);
      expect(scope.phaseIds).toBeUndefined();
      expect(mockedDb.query).toHaveBeenCalledTimes(1);
    });

    it("Member applies filter when setting ON and not PM/guest/privileged in DB", async () => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: false,
            is_guest: false,
            is_project_manager: false,
          },
        ])
      );

      const scope = await resolveAssigneeTaskScope(
        USER_ID,
        PROJECT_ID,
        session({ role_name: "Member" })
      );

      expect(scope).toEqual({
        applyFilter: true,
        teamMemberId: TEAM_MEMBER_ID,
        includeAssignedPhases: true,
      });
    });

    it("a project member (assigned to the project itself) sees the whole project even as Member", async () => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: false,
            is_guest: false,
            is_project_manager: false,
            is_project_assignee: true,
            is_phase_only: false,
            assigned_phase_ids: [],
          },
        ])
      );
      const scope = await resolveAssigneeTaskScope(USER_ID, PROJECT_ID, session({ role_name: "Member" }));
      expect(scope.applyFilter).toBe(false);
    });

    it("Project Manager bypasses via DB even as Member session", async () => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: false,
            is_guest: false,
            is_project_manager: true,
          },
        ])
      );

      const scope = await resolveAssigneeTaskScope(
        USER_ID,
        PROJECT_ID,
        session({ role_name: "Member" })
      );

      expect(scope.applyFilter).toBe(false);
    });

    it("DB-backed Team Lead / Guest bypass when session is incomplete", async () => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: true,
            is_guest: false,
            is_project_manager: false,
          },
        ])
      );

      const scope = await resolveAssigneeTaskScope(
        USER_ID,
        PROJECT_ID,
        session({ role_name: "Member" })
      );
      expect(scope.applyFilter).toBe(false);

      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: false,
            is_guest: true,
            is_project_manager: false,
          },
        ])
      );
      const guestScope = await resolveAssigneeTaskScope(
        USER_ID,
        PROJECT_ID,
        session({ role_name: "Member" })
      );
      expect(guestScope.applyFilter).toBe(false);
    });

    it("setting OFF → no filter for Member", async () => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: false,
            team_member_id: TEAM_MEMBER_ID,
            is_privileged_role: false,
            is_guest: false,
            is_project_manager: false,
          },
        ])
      );

      const scope = await resolveAssigneeTaskScope(
        USER_ID,
        PROJECT_ID,
        session({ role_name: "Member" })
      );
      expect(scope.applyFilter).toBe(false);
    });
  });

  describe("view contract — shared filter used by List/Board/Roadmap/Calendar/search", () => {
    const restrictedScope = {
      applyFilter: true,
      teamMemberId: TEAM_MEMBER_ID,
    };

    it("List/Board/Roadmap single-project filter binds team member and visible clause", () => {
      const filter = buildAssigneeScopeFilter(restrictedScope, "t.id", 2);
      expect(filter.params).toEqual([TEAM_MEMBER_ID]);
      expect(filter.clause).toContain("tasks_assignees");
      expect(filter.clause).toContain("$2::UUID");
      expect(filter.clause).toContain("parent_task_id");
    });

    it("exempt scope yields empty clause for all single-project views", () => {
      expect(
        buildAssigneeScopeFilter(
          { applyFilter: false, teamMemberId: TEAM_MEMBER_ID },
          "t.id",
          2
        )
      ).toEqual({ clause: "", params: [] });
    });

    it("Calendar / search multi-project clause skips for an Owner/Admin session", () => {
      expect(buildMultiProjectAssigneeScopeClause("t.id", 2, true, true)).toBe("");
    });

    it("Calendar / search multi-project clause only applies access overrides for a Team Lead / Guest session", () => {
      const clause = buildMultiProjectAssigneeScopeClause("t.id", 2, true);
      expect(clause).toContain("project_access_overrides");
      expect(clause).not.toContain("restrict_tasks_to_assignee");
    });

    it("Calendar / search multi-project clause includes Guest + privileged role + assignee visibility", () => {
      const clause = buildMultiProjectAssigneeScopeClause("t.id", 2, false);
      expect(clause).toContain("restrict_tasks_to_assignee");
      expect(clause).toContain("'Owner', 'Admin')");
      expect(clause).not.toContain("'Team Lead'");
      // Assigned to the project itself (not added only through a task) sees the whole project.
      expect(clause).toContain("added_via_task_assignment IS FALSE");
      expect(clause).not.toContain("reports_to_member_id");
      expect(clause).toContain("is_guest = TRUE");
      expect(clause).toContain("'GUEST'");
      expect(clause).toContain("'PROJECT_MANAGER'");
      expect(clause).toContain("tasks_assignees");
    });

    it("visible-tasks clause covers the assigned task, not the parent of an assigned subtask", () => {
      const clause = buildAssigneeVisibleTasksClause("t.id", 3);
      expect(clause).toMatch(/task_id FROM tasks_assignees/);
      expect(clause).toContain("$3::UUID");
      expect(clause).not.toMatch(/SELECT parent_task_id\s+FROM tasks/);
      expect(clause).not.toContain("scope_chain");
    });

    it("visible-tasks clause no longer covers the reports-to chain (team scope retired)", () => {
      const clause = buildAssigneeVisibleTasksClause("t.id", 3, true);
      expect(clause).not.toContain("scope_chain");
      expect(clause).toContain("team_member_id = $3::UUID");
    });
  });

  describe("task state matrix — Member with restrict ON", () => {
    const member = session({ role_name: "Member" });

    const mockViewRow = (overrides: Record<string, unknown>) => {
      mockedDb.query.mockResolvedValueOnce(
        mockQueryResult([
          {
            restrict_on: true,
            team_member_id: TEAM_MEMBER_ID,
            is_guest: false,
            is_privileged_role: false,
            is_project_manager: false,
            is_visible: false,
            is_directly_assigned: false,
            is_parent_of_visible_subtask: false,
            is_task_granted: false,
            override_level: null,
            ...overrides,
          },
        ])
      );
    };

    it("assigned → can view and edit", async () => {
      mockViewRow({ is_visible: true, is_directly_assigned: true });
      expect(await canUserViewTask(USER_ID, TASK_ID, member)).toBe(true);

      mockViewRow({ is_directly_assigned: true });
      expect(await canUserEditTask(USER_ID, TASK_ID, member)).toBe(true);
    });

    it("unassigned → cannot view or edit", async () => {
      mockViewRow({ is_visible: false, is_directly_assigned: false });
      expect(await canUserViewTask(USER_ID, TASK_ID, member)).toBe(false);

      mockViewRow({ is_directly_assigned: false });
      expect(await canUserEditTask(USER_ID, TASK_ID, member)).toBe(false);
    });

    it("parent of an assigned subtask (not assigned itself) → hidden: the subtask is listed on its own", async () => {
      // is_parent_of_visible_subtask only counts subtasks granted by a 'tasks' override now.
      mockViewRow({ is_directly_assigned: false });
      expect(await canUserViewTask(USER_ID, TASK_ID, member)).toBe(false);

      mockViewRow({ is_directly_assigned: false });
      expect(await canUserEditTask(USER_ID, TASK_ID, member)).toBe(false);

      mockViewRow({ is_directly_assigned: false });
      expect(await isAssigneeScopeReadonlyForTask(USER_ID, TASK_ID, member)).toBe(false);
    });

    it("multi-assignee (member is one of several) → view and edit", async () => {
      // Visibility SQL is OR over tasks_assignees — any match is enough.
      mockViewRow({ is_visible: true, is_directly_assigned: true });
      expect(await canUserViewTask(USER_ID, TASK_ID, member)).toBe(true);

      mockViewRow({ is_directly_assigned: true });
      expect(await canUserEditTask(USER_ID, TASK_ID, member)).toBe(true);

      const visible = buildAssigneeVisibleTasksClause("t.id", 1);
      expect(visible).toContain("tasks_assignees WHERE team_member_id");
    });

    it("readonly SQL expression only flags the parent of a granted subtask", () => {
      const expr = buildAssigneeScopeReadonlyExpression("t.id", 2);
      expect(expr).toContain("NOT EXISTS");
      expect(expr).toContain("tasks_assignees");
      expect(expr).toContain("project_access_task_grants");
      expect(expr).not.toContain("JOIN tasks_assignees ta ON ta.task_id = st.id");
    });
  });

  describe("notification / mention deep-link exception (TVR-12)", () => {
    const member = session({ role_name: "Member" });

    it("denies detail access without visibility or notification proof", async () => {
      mockedDb.query
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              restrict_on: true,
              is_guest: false,
              is_privileged_role: false,
              is_project_manager: false,
              is_visible: false,
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([{ has_access: false }]));

      expect(
        await canUserAccessTaskDetail(USER_ID, TASK_ID, member, {
          requireNotificationLink: true,
          notificationLinkFrom: "notification",
        })
      ).toBe(false);
    });

    it("allows detail access with notification proof + from=notification", async () => {
      mockedDb.query
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              restrict_on: true,
              is_guest: false,
              is_privileged_role: false,
              is_project_manager: false,
              is_visible: false,
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([{ has_access: true }]));

      expect(
        await canUserAccessTaskDetail(USER_ID, TASK_ID, member, {
          requireNotificationLink: true,
          notificationLinkFrom: "notification",
        })
      ).toBe(true);
    });

    it("blocks notification proof when deep-link from is missing", async () => {
      mockedDb.query
        .mockResolvedValueOnce(
          mockQueryResult([
            {
              restrict_on: true,
              is_guest: false,
              is_privileged_role: false,
              is_project_manager: false,
              is_visible: false,
            },
          ])
        )
        .mockResolvedValueOnce(mockQueryResult([{ has_access: true }]));

      expect(
        await canUserAccessTaskDetail(USER_ID, TASK_ID, member, {
          requireNotificationLink: true,
          notificationLinkFrom: null,
        })
      ).toBe(false);
    });
  });

  describe("privileged roles always see/edit any task", () => {
    it.each([
      ["Owner", session({ owner: true, role_name: "Owner" })],
      ["Admin", session({ is_admin: true, role_name: "Admin" })],
    ] as const)("%s bypasses view/edit without DB visibility check", async (_label, user) => {
      expect(await canUserViewTask(USER_ID, TASK_ID, user)).toBe(true);
      expect(await canUserEditTask(USER_ID, TASK_ID, user)).toBe(true);
      expect(mockedDb.query).not.toHaveBeenCalled();
    });

    it("Guest sees and edits any task of their project without an access override", async () => {
      const row = {
        id: TASK_ID,
        restrict_on: true,
        team_member_id: TEAM_MEMBER_ID,
        override_level: null,
        is_phase_only: false,
        in_assigned_phase: false,
        is_guest: true,
        is_privileged_role: false,
        is_project_manager: false,
        is_directly_assigned: false,
        is_task_granted: false,
        is_parent_of_visible_subtask: false,
      };
      mockedDb.query
        .mockResolvedValueOnce(mockQueryResult([row]))
        .mockResolvedValueOnce(mockQueryResult([row]));
      const guest = session({ is_guest: true });
      expect(await canUserViewTask(USER_ID, TASK_ID, guest)).toBe(true);
      expect(await canUserEditTask(USER_ID, TASK_ID, guest)).toBe(true);
    });

    it("Team Lead (project member) sees and edits any task even when not assigned", async () => {
      const row = {
        id: TASK_ID,
        restrict_on: true,
        team_member_id: TEAM_MEMBER_ID,
        is_phase_only: false,
        in_assigned_phase: false,
        is_guest: false,
        is_privileged_role: true,
        is_project_manager: false,
        is_visible: false,
        is_directly_assigned: false,
      };
      mockedDb.query
        .mockResolvedValueOnce(mockQueryResult([row]))
        .mockResolvedValueOnce(mockQueryResult([row]));
      const teamLead = session({ role_name: "Team Lead" });
      expect(await canUserViewTask(USER_ID, TASK_ID, teamLead)).toBe(true);
      expect(await canUserEditTask(USER_ID, TASK_ID, teamLead)).toBe(true);
    });
  });

  describe("TVR-18 excluded surfaces", () => {
    it("documents Reports / Workload / Insights as out of scope", () => {
      expect(ASSIGNEE_SCOPE_EXCLUDED_SURFACES).toEqual(
        expect.arrayContaining([
          "reports",
          "team-lead-reports",
          "workload",
          "project-insights",
          "project-overview-dashboard",
        ])
      );
    });
  });
});

describe("restrict_tasks_to_assignee — project assignee sees the whole project, task-only assignee sees the task", () => {
  const lead = session({ role_name: "Team Lead" });
  const scopeRow = (overrides: Partial<IAssigneeScopeRow> = {}): IAssigneeScopeRow => ({
    restrict_on: true,
    team_member_id: TEAM_MEMBER_ID,
    is_privileged_role: false,
    is_guest: false,
    is_project_manager: false,
    is_project_assignee: false,
    is_phase_only: false,
    assigned_phase_ids: [],
    override_level: null,
    ...overrides,
  });
  const taskRow = (overrides: Partial<ITaskAccessRow> = {}): ITaskAccessRow => ({
    restrict_on: true,
    team_member_id: TEAM_MEMBER_ID,
    override_level: null,
    is_phase_only: false,
    in_assigned_phase: false,
    is_guest: false,
    is_privileged_role: false,
    is_project_manager: false,
    is_project_assignee: false,
    is_directly_assigned: false,
    is_task_granted: false,
    is_parent_of_visible_subtask: false,
    ...overrides,
  });

  it("assigned to the project itself (Member, Team Lead or Head): no filter at all, in every grouping", () => {
    for (const user of [session(), lead]) {
      expect(assigneeScopeFromRow(scopeRow({ is_project_assignee: true }), user)).toEqual({
        applyFilter: false,
        teamMemberId: TEAM_MEMBER_ID,
      });
    }
    const row = taskRow({ is_project_assignee: true });
    expect(taskViewFromRow(row, false)).toBe("visible");
    expect(taskEditFromRow(row, false)).toBe(true);
    expect(taskReadonlyFromRow(row, false)).toBe(false);
  });

  it("added to the project only by a task assignment: own tasks plus their phases' tasks, no team scope", () => {
    expect(assigneeScopeFromRow(scopeRow(), lead)).toEqual({
      applyFilter: true,
      teamMemberId: TEAM_MEMBER_ID,
      includeAssignedPhases: true,
    });
    expect(taskViewFromRow(taskRow(), false)).toBe("hidden");
    expect(taskViewFromRow(taskRow({ is_directly_assigned: true }), false)).toBe("visible");
  });

  it("setting OFF → unchanged: a Team Lead (or Member) sees every task", () => {
    expect(assigneeScopeFromRow(scopeRow({ restrict_on: false }), lead).applyFilter).toBe(false);
    expect(assigneeScopeFromRow(scopeRow({ restrict_on: false }), session()).applyFilter).toBe(false);
    expect(taskViewFromRow(taskRow({ restrict_on: false }), false)).toBe("visible");
  });

  it("the project's Project Manager is unaffected", () => {
    expect(assigneeScopeFromRow(scopeRow({ is_project_manager: true }), lead).applyFilter).toBe(false);
    expect(taskViewFromRow(taskRow({ is_project_manager: true }), false)).toBe("visible");
  });

  it("an access override of whole_project is unaffected", () => {
    expect(assigneeScopeFromRow(scopeRow({ override_level: "whole_project" }), lead).applyFilter).toBe(false);
    expect(taskViewFromRow(taskRow({ override_level: "whole_project" }), false)).toBe("visible");
  });

  it("'tasks' and 'phases' overrides keep restricting a project assignee", () => {
    expect(assigneeScopeFromRow(scopeRow({ override_level: "tasks", is_project_assignee: true }), lead)).toEqual({
      applyFilter: true,
      teamMemberId: TEAM_MEMBER_ID,
    });
    expect(taskViewFromRow(taskRow({ override_level: "tasks", is_project_assignee: true }), false)).toBe("hidden");
    expect(
      assigneeScopeFromRow(
        scopeRow({ override_level: "phases", is_phase_only: true, is_project_assignee: true, assigned_phase_ids: ["ph"] }),
        lead
      )
    ).toEqual({ applyFilter: true, teamMemberId: TEAM_MEMBER_ID, phaseIds: ["ph"] });
    expect(taskViewFromRow(taskRow({ override_level: "none", is_project_assignee: true }), false)).toBe("denied");
  });

  it("Owner/Admin are exempt in the DB columns, a Team Lead role is not", () => {
    const scopeColumns = buildAssigneeScopeColumnsSql("$1", "r_scope");
    expect(scopeColumns).toContain("IN ('Owner', 'Admin')");
    expect(scopeColumns).not.toContain("'Team Lead'");
    expect(buildTaskAccessColumnsSql("$1")).not.toContain("'Team Lead'");
  });

  it("the columns read the project assignment from project_members.added_via_task_assignment", () => {
    expect(buildAssigneeScopeColumnsSql("$1", "r_scope")).toContain("AS is_project_assignee");
    expect(buildTaskAccessColumnsSql("$1")).toContain("AS is_project_assignee");
    expect(buildTaskAccessColumnsSql("$1")).toContain("added_via_task_assignment IS FALSE");
    expect(buildTaskAccessColumnsSql("$1")).not.toContain("scope_chain");
  });
});

describe("restrict_tasks_to_assignee — phase assignees see their phases' tasks", () => {
  const taskRow = (overrides: Partial<ITaskAccessRow> = {}): ITaskAccessRow => ({
    restrict_on: true,
    team_member_id: TEAM_MEMBER_ID,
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

  it("the restricted filter (Member or Team Lead) includes every task of the phases they are an assignee of", () => {
    const { clause } = buildAssigneeScopeFilter(
      { applyFilter: true, teamMemberId: TEAM_MEMBER_ID, includeAssignedPhases: true },
      "t.id",
      3
    );
    expect(clause).toContain("project_phase_assignees ppa_map");
    expect(clause).toContain("ppa_map.team_member_id = $3::UUID");
    expect(clause).toContain("pp_map.default_assignee_id = $3::UUID");
    // Own phase or (for a subtask) the parent's phase, gated like phase-only access.
    expect(clause).toContain("tp_map.task_id = t_map.id OR tp_map.task_id = t_map.parent_task_id");
    expect(clause).toContain("p_map.phase_assignees_enabled IS TRUE");
  });

  it("the parent check of the subtask-only rows uses the same predicate, so tasks of their phases stay nested", () => {
    const parentVisible = buildAssigneeVisibleTasksClause("t.parent_task_id", 3, true);
    expect(parentVisible).toContain("WHERE t_map.id = t.parent_task_id");
  });

  it("a 'tasks' override (no includeAssignedPhases) does not get the phase widening", () => {
    expect(buildMemberVisibleTasksSql("t.id", "tm.id")).not.toContain("project_phase_assignees");
    const { clause } = buildAssigneeScopeFilter({ applyFilter: true, teamMemberId: TEAM_MEMBER_ID }, "t.id", 3);
    expect(clause).not.toContain("project_phase_assignees");
    expect(taskViewFromRow(taskRow({ override_level: "tasks", in_assigned_phase: true }), false)).toBe("hidden");
  });

  it("the multi-project clause (calendar, quick search) includes their phases' tasks too", () => {
    expect(buildMultiProjectAssigneeScopeClause("t.id", 1, false)).toContain("ppa_map.team_member_id = mo_scope.id");
  });

  it("task detail: a task of their phase (no own task) is visible and editable, not read-only", () => {
    const row = taskRow({ in_assigned_phase: true });
    expect(taskViewFromRow(row, false)).toBe("visible");
    expect(taskEditFromRow(row, false)).toBe(true);
    expect(taskReadonlyFromRow(row, false)).toBe(false);
  });

  it("task detail: a task of another phase stays hidden", () => {
    expect(taskViewFromRow(taskRow(), false)).toBe("hidden");
    expect(taskEditFromRow(taskRow(), false)).toBe(false);
  });

  it("Member and Team Lead get the same scope shape (phase widening applies to both)", () => {
    const row: IAssigneeScopeRow = {
      restrict_on: true,
      team_member_id: TEAM_MEMBER_ID,
      is_privileged_role: false,
      is_guest: false,
      is_project_manager: false,
      is_phase_only: false,
      assigned_phase_ids: [],
      override_level: null,
    };
    expect(assigneeScopeFromRow(row, session()).includeAssignedPhases).toBe(true);
    expect(assigneeScopeFromRow(row, session({ role_name: "Team Lead" })).includeAssignedPhases).toBe(true);
  });
});
