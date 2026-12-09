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
    mockedQuery.mockResolvedValueOnce(membership("Member"));

    await expect(resolvePhaseVisibility(session(), "project-1")).resolves.toEqual({
      restricted: true,
      memberIds: ["tm-me"],
    });
  });

  it("restricts a Team Lead to their own tasks and their team's", async () => {
    mockedQuery
      .mockResolvedValueOnce(membership("Team Lead"))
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

describe("buildPhaseHasMemberTasksClause", () => {
  it("ignores archived tasks and also matches parents of assigned subtasks", () => {
    const clause = buildPhaseHasMemberTasksClause("pp.id", "$2");

    expect(clause).toContain("tp.phase_id = pp.id");
    expect(clause).toContain("t.archived IS FALSE");
    expect(clause).toContain("st.parent_task_id = t.id");
    expect(clause).toContain("ANY($2::UUID[])");
  });
});
