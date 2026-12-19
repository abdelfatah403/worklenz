/**
 * Home > My tasks: "Assigned to me" (group_by=0) must only contain tasks where the caller is an
 * assignee, Team Leads included. The broader project / managed-member visibility belongs to
 * "All" (group_by=2) only. Every Home endpoint builds its WHERE through getTasksByGroupClosure,
 * so the SQL of any of them proves list, counts and filter options stay consistent.
 */
jest.unmock("../shared/home-task-query-builder");
jest.unmock("../shared/validation-helpers");
jest.unmock("../shared/home-preferences");
jest.unmock("../shared/home-pins");
jest.unmock("../shared/team-permissions");

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));

jest.mock("../shared/io", () => ({ __esModule: true, IO: {} }));

jest.mock("../shared/assignee-task-scope", () => ({
  __esModule: true,
  buildMultiProjectAssigneeScopeClause: jest.fn().mockReturnValue(""),
  isAssigneeScopeSessionExempt: jest.fn().mockReturnValue(true),
}));

import db from "../config/db";
import HomePageController from "../controllers/home-page-controller";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;

const teamLeadUser = { id: "user-1", team_id: "team-1", role_name: "Team Lead" };
const memberUser = { id: "user-2", team_id: "team-1", role_name: "Member" };

const PROJECT_MEMBERSHIP = /FROM project_members pm/;
const MANAGED_MEMBERS = /team_lead_managed_members/;
const ASSIGNEE_ONLY = /team_member_id = \(SELECT id FROM team_members WHERE user_id = \$2 AND team_id = \$1/;

const collectSql = async (user: unknown, groupBy: string): Promise<string[]> => {
  mockedQuery.mockReset();
  mockedQuery.mockResolvedValue(createQueryResult([]));
  await HomePageController.getTaskFilterOptions(
    createMockRequest({ user, query: { group_by: groupBy } }),
    createMockResponse()
  );
  return mockedQuery.mock.calls.map(call => call[0] as string);
};

describe("Home 'Assigned to me' for Team Leads", () => {
  it("only matches tasks the Team Lead is assigned to (group 0), not project or managed-member tasks", async () => {
    const statements = await collectSql(teamLeadUser, "0");
    expect(statements.length).toBeGreaterThan(0);
    for (const sql of statements) {
      expect(sql).toMatch(ASSIGNEE_ONLY);
      expect(sql).not.toMatch(PROJECT_MEMBERSHIP);
      expect(sql).not.toMatch(MANAGED_MEMBERS);
    }
  });

  it("defaults to the same assigned-only scope when group_by is missing or invalid", async () => {
    for (const sql of await collectSql(teamLeadUser, "bogus")) {
      expect(sql).toMatch(ASSIGNEE_ONLY);
      expect(sql).not.toMatch(PROJECT_MEMBERSHIP);
    }
  });

  it("uses the same predicate for a Team Lead and a plain member in group 0", async () => {
    const lead = await collectSql(teamLeadUser, "0");
    const member = await collectSql(memberUser, "0");
    expect(lead).toEqual(member);
  });

  it("still gives the Team Lead project and managed-member tasks under 'All' (group 2)", async () => {
    const statements = await collectSql(teamLeadUser, "2");
    for (const sql of statements) {
      expect(sql).toMatch(PROJECT_MEMBERSHIP);
      expect(sql).toMatch(MANAGED_MEMBERS);
      expect(sql).toMatch(/assigned_by = \$2/);
    }
  });

  it("shows the tasks someone is a reporter of under 'All' (group 2) only", async () => {
    for (const user of [teamLeadUser, memberUser]) {
      for (const sql of await collectSql(user, "2")) expect(sql).toMatch(/FROM task_reporters/);
      for (const sql of await collectSql(user, "0")) expect(sql).not.toMatch(/WHERE.*FROM task_reporters|IN \(\s*SELECT task_id\s+FROM task_reporters/);
    }
  });

  it("keeps 'All' (group 2) unchanged for plain members", async () => {
    for (const sql of await collectSql(memberUser, "2")) {
      expect(sql).not.toMatch(PROJECT_MEMBERSHIP);
      expect(sql).toMatch(/assigned_by = \$2/);
    }
  });
});
