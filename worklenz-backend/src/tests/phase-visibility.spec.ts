/**
 * Phase visibility: Members only see phases where they have tasks, Team Leads those where they or
 * their team do. Owner/Admin/Project Manager see everything.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
  },
}));

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import {
  buildPhaseHasMemberTasksClause,
  buildPhaseVisibilityColumnsSql,
  buildPhaseVisibilityFilter,
  getVisiblePhaseIds,
  resolvePhaseVisibility,
} from "../shared/phase-visibility";

const mockedQuery = db.query as jest.Mock;

const session = (overrides: Partial<IPassportSession> = {}): IPassportSession =>
  ({ id: "user-1", team_id: "team-1", owner: false, ...overrides }) as IPassportSession;

const membership = (roleName: string, isExempt = false) => ({
  rows: [{ team_member_id: "tm-me", role_name: roleName, is_exempt: isExempt }],
});

beforeEach(() => {
  mockedQuery.mockReset();
});

describe("resolvePhaseVisibility", () => {
  it("restricts a Member to their own tasks", async () => {
    mockedQuery
      .mockResolvedValueOnce(membership("Member"))
      // No phase-only access (a project member, or not assigned to any phase)
      .mockResolvedValueOnce({ rows: [] });

    await expect(resolvePhaseVisibility(session(), "project-1")).resolves.toEqual({
      restricted: true,
      memberIds: ["tm-me"],
    });
  });

  it("restricts a Team Lead to their own tasks and their team's", async () => {
    mockedQuery
      .mockResolvedValueOnce(membership("Team Lead"))
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "tm-a" }, { id: "tm-b" }] });

    await expect(resolvePhaseVisibility(session(), "project-1")).resolves.toEqual({
      restricted: true,
      memberIds: ["tm-me", "tm-a", "tm-b"],
    });
    expect(mockedQuery).toHaveBeenLastCalledWith(expect.stringContaining("WITH RECURSIVE my_team"), [
      "tm-me",
      "team-1",
    ]);
  });

  it.each(["Owner", "Admin"])("does not restrict the %s role", async roleName => {
    mockedQuery.mockResolvedValueOnce(membership(roleName));

    await expect(resolvePhaseVisibility(session(), "project-1")).resolves.toEqual({
      restricted: false,
    });
  });

  it("does not restrict the team owner and does not even query", async () => {
    await expect(resolvePhaseVisibility(session({ owner: true }), "project-1")).resolves.toEqual({
      restricted: false,
    });
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("does not restrict the project's Project Manager or a guest", async () => {
    mockedQuery.mockResolvedValueOnce(membership("Member", true));

    await expect(resolvePhaseVisibility(session(), "project-1")).resolves.toEqual({
      restricted: false,
    });
  });

  it("shows exactly the assigned phases to a phase-only assignee (not a project member)", async () => {
    mockedQuery
      .mockResolvedValueOnce(membership("Team Lead"))
      .mockResolvedValueOnce({ rows: [{ team_member_id: "tm-me", phase_ids: ["ph-1", "ph-2"] }] });

    await expect(resolvePhaseVisibility(session(), "project-1")).resolves.toEqual({
      restricted: true,
      memberIds: [],
      phaseIds: ["ph-1", "ph-2"],
    });
    // The phase-only lookup excludes project members, guests and Owner/Admin in SQL.
    const [phaseOnlySql, phaseOnlyParams] = mockedQuery.mock.calls[1];
    expect(phaseOnlySql).toContain("project_phase_assignees");
    expect(phaseOnlySql).toContain("NOT EXISTS");
    expect(phaseOnlySql).toContain("phase_assignees_enabled IS TRUE");
    expect(phaseOnlyParams).toEqual(["user-1", "project-1"]);
  });

  it("shows nothing to someone with no active membership in the project's team", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [] });

    await expect(resolvePhaseVisibility(session(), "project-1")).resolves.toEqual({
      restricted: true,
      memberIds: [],
    });
  });
});

describe("getVisiblePhaseIds", () => {
  it("returns every phase when not restricted, without querying", async () => {
    await expect(getVisiblePhaseIds({ restricted: false }, ["p1", "p2"])).resolves.toEqual(
      new Set(["p1", "p2"])
    );
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("returns only the phases that have tasks for the given members", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ id: "p2" }] });

    await expect(
      getVisiblePhaseIds({ restricted: true, memberIds: ["tm-me"] }, ["p1", "p2"])
    ).resolves.toEqual(new Set(["p2"]));
    expect(mockedQuery).toHaveBeenCalledWith(expect.stringContaining("tasks_assignees"), [
      ["p1", "p2"],
      ["tm-me"],
    ]);
  });

  it("shows no phase when there is no member to match tasks against", async () => {
    await expect(
      getVisiblePhaseIds({ restricted: true, memberIds: [] }, ["p1"])
    ).resolves.toEqual(new Set());
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});

describe("getVisiblePhaseIds — phase-only access", () => {
  it("keeps only the assigned phases, without querying", async () => {
    await expect(
      getVisiblePhaseIds({ restricted: true, memberIds: [], phaseIds: ["p2"] }, ["p1", "p2", "p3"])
    ).resolves.toEqual(new Set(["p2"]));
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});

describe("buildPhaseVisibilityFilter", () => {
  it("filters by phase id for phase-only access and by member tasks otherwise", () => {
    expect(
      buildPhaseVisibilityFilter({ restricted: true, memberIds: [], phaseIds: ["p1"] }, "pp.id", "$2")
    ).toEqual({ clause: "AND pp.id = ANY($2::UUID[])", value: ["p1"] });

    const byMember = buildPhaseVisibilityFilter({ restricted: true, memberIds: ["tm"] }, "pp.id", "$2");
    expect(byMember.clause).toContain("tasks_assignees");
    expect(byMember.value).toEqual(["tm"]);

    expect(buildPhaseVisibilityFilter({ restricted: false }, "pp.id", "$2")).toEqual({
      clause: "",
      value: null,
    });
  });
});

describe("buildPhaseHasMemberTasksClause", () => {
  it("ignores archived tasks and also matches parents of assigned subtasks", () => {
    const clause = buildPhaseHasMemberTasksClause("pp.id", "$2");

    expect(clause).toContain("tp.phase_id = pp.id");
    expect(clause).toContain("t.archived IS FALSE");
    expect(clause).toContain("st.parent_task_id = t.id");
    expect(clause).toContain("ANY($2::UUID[])");
  });
});

describe("buildPhaseHasMemberTasksClause — phase assignees", () => {
  it("always shows a phase the requester (first member id) is an assignee of, phase assignees enabled", () => {
    const clause = buildPhaseHasMemberTasksClause("pp.id", "$2");
    expect(clause).toContain("pp_me.id = pp.id");
    expect(clause).toContain("p_me.phase_assignees_enabled IS TRUE");
    expect(clause).toContain("ppa_me.team_member_id = ($2::UUID[])[1]");
    expect(clause).toContain("pp_me.default_assignee_id = ($2::UUID[])[1]");
  });

  it("not for a 'tasks' access override", () => {
    expect(buildPhaseHasMemberTasksClause("pp.id", "$2", true)).not.toContain("project_phase_assignees");
  });
});

describe("resolvePhaseVisibility — role-based, no project setting", () => {
  it("the exempt column no longer depends on the restrict setting or on how the member joined", () => {
    const sql = buildPhaseVisibilityColumnsSql();
    expect(sql).not.toContain("p.restrict_tasks_to_assignee");
    expect(sql).not.toContain("added_via_task_assignment");
    expect(sql).toContain("'PROJECT_MANAGER', 'GUEST'");
  });

  it.each(["Member", "Team Lead"])("a %s who is not exempt only sees the phases of their tasks", async (role) => {
    mockedQuery.mockResolvedValueOnce(membership(role, false)).mockResolvedValue({ rows: [] });
    const visibility = await resolvePhaseVisibility(session(), "project-1");
    expect(visibility.restricted).toBe(true);
  });
});
