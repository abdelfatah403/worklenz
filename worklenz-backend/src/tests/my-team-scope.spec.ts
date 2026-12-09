/**
 * Home > My Team scoping: a Team Lead only sees the members who report to them.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
  },
}));

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { buildMyTeamCondition, resolveMyTeamScope } from "../shared/my-team-scope";

const mockedQuery = db.query as jest.Mock;

const session = (overrides: Partial<IPassportSession> = {}): IPassportSession =>
  ({
    id: "user-1",
    team_id: "team-1",
    owner: false,
    ...overrides,
  }) as IPassportSession;

describe("resolveMyTeamScope", () => {
  it("restricts a Team Lead to their own team member id", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ id: "tm-lead", role_name: "Team Lead" }] });

    await expect(resolveMyTeamScope(session())).resolves.toEqual({
      restricted: true,
      leadMemberId: "tm-lead",
    });
    expect(mockedQuery).toHaveBeenCalledWith(expect.stringContaining("tm.active = TRUE"), [
      "user-1",
      "team-1",
    ]);
  });

  it.each(["Admin", "Owner"])("does not restrict the %s role", async roleName => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ id: "tm-1", role_name: roleName }] });

    await expect(resolveMyTeamScope(session())).resolves.toEqual({ restricted: false });
  });

  it("gives a Member no My Team data at all", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ id: "tm-1", role_name: "Member" }] });

    await expect(resolveMyTeamScope(session())).resolves.toEqual({
      restricted: true,
      leadMemberId: null,
    });
  });

  it("never restricts the team owner, and does not even query for them", async () => {
    await expect(resolveMyTeamScope(session({ owner: true }))).resolves.toEqual({
      restricted: false,
    });
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("does not restrict when the user has no active member row in the team", async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [] });

    await expect(resolveMyTeamScope(session())).resolves.toEqual({ restricted: false });
  });

  it("does not restrict when there is no session user or team", async () => {
    await expect(resolveMyTeamScope(undefined)).resolves.toEqual({ restricted: false });
    await expect(resolveMyTeamScope(session({ team_id: undefined }))).resolves.toEqual({
      restricted: false,
    });
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});

describe("buildMyTeamCondition", () => {
  it("uses the given placeholder for the lead and keeps $1 as the team id", () => {
    const condition = buildMyTeamCondition("$3");

    expect(condition).toContain("team_members.id <> $3::UUID");
    expect(condition).toContain("tm.reports_to_member_id = $3::UUID");
    expect(condition).toContain("tm.team_id = $1");
  });

  it("walks indirect reports with a bounded recursion", () => {
    const condition = buildMyTeamCondition("$2");

    expect(condition).toContain("WITH RECURSIVE my_team");
    expect(condition).toContain("tm.reports_to_member_id = mt.id");
    expect(condition).toContain("mt.level < 10");
  });
});
