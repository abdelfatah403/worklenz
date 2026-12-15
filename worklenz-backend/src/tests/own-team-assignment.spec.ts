/**
 * Unit tests (mocked database) for rule D of shared/task-edit-restrictions.ts: a Team Lead or Head only
 * assigns tasks to themselves and to the people who report to them.
 */
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/i18n-helper", () => ({
  I18nHelper: {
    getUserLanguage: jest.fn().mockResolvedValue("en"),
    translate: jest.fn((key: string) => key),
  },
}));

import db from "../config/db";
import {
  getAssigneesOutsideOwnTeamForTask,
  getAssigneesOutsideOwnTeamForTasks,
  getAssigneesOutsideOwnTeamInProject,
  getProjectTaskPolicy,
  getRestrictionMessage,
  getTaskFieldPermissionFlags,
  TASK_RESTRICTION_CODES,
  toAssigneeIds,
} from "../shared/task-edit-restrictions";

const query = db.query as jest.Mock;

const LEAD = "tm-lead";
const REPORT = "tm-report";
const INDIRECT_REPORT = "tm-indirect";
const OUTSIDER = "tm-outsider";

const policyRow = (overrides: Record<string, unknown> = {}) => ({
  members_cannot_edit_fields: true,
  require_approval: true,
  require_subtasks_done: true,
  leads_assign_own_team_only: true,
  team_id: "team-1",
  team_member_id: LEAD,
  is_guest: false,
  is_admin_or_owner: false,
  is_team_lead: true,
  has_reports: true,
  is_project_manager: false,
  ...overrides,
});

/** First query: the policy row. Second query (when it runs): the lead's own team. */
const mockPolicyAndTeam = (row: Record<string, unknown> | null, team: string[] = [REPORT, INDIRECT_REPORT]) => {
  query.mockReset();
  query.mockResolvedValueOnce({ rows: row ? [row] : [] });
  query.mockResolvedValueOnce({ rows: team.map(id => ({ id })) });
};

describe("Team Leads and Heads only assign tasks to their own team", () => {
  it("lets a Team Lead assign themselves and their direct and indirect reports", async () => {
    mockPolicyAndTeam(policyRow());
    expect(await getAssigneesOutsideOwnTeamInProject("user-1", "project-1", [LEAD, REPORT, INDIRECT_REPORT])).toEqual([]);
  });

  it("refuses a member who does not report to the Team Lead", async () => {
    mockPolicyAndTeam(policyRow());
    expect(await getAssigneesOutsideOwnTeamForTask("user-1", "task-1", [REPORT, OUTSIDER])).toEqual([OUTSIDER]);
  });

  it("applies to a Head (someone people report to) without the Team Lead role", async () => {
    mockPolicyAndTeam(policyRow({ is_team_lead: false, has_reports: true }));
    expect(await getAssigneesOutsideOwnTeamInProject("user-1", "project-1", [OUTSIDER])).toEqual([OUTSIDER]);
  });

  it("still applies when the Team Lead is the project's Project Manager", async () => {
    mockPolicyAndTeam(policyRow({ is_project_manager: true }));
    expect(await getAssigneesOutsideOwnTeamInProject("user-1", "project-1", [OUTSIDER])).toEqual([OUTSIDER]);
  });

  it("a Team Lead nobody reports to can only assign themselves", async () => {
    mockPolicyAndTeam(policyRow({ has_reports: false }), []);
    expect(await getAssigneesOutsideOwnTeamInProject("user-1", "project-1", [LEAD, REPORT])).toEqual([REPORT]);
  });

  it.each([
    ["an Owner or Admin", { is_admin_or_owner: true }],
    ["a Project Manager who is not a Team Lead or Head", { is_team_lead: false, has_reports: false, is_project_manager: true }],
    ["anyone when the setting is off", { leads_assign_own_team_only: false }],
  ])("does not limit %s", async (_name, overrides) => {
    mockPolicyAndTeam(policyRow(overrides));
    expect(await getAssigneesOutsideOwnTeamInProject("user-1", "project-1", [OUTSIDER])).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("is OFF when the organization row does not carry the setting (optional rule)", async () => {
    mockPolicyAndTeam(policyRow({ leads_assign_own_team_only: undefined }));
    expect((await getProjectTaskPolicy("user-1", "project-1")).isAssignmentLimitedToOwnTeam).toBe(false);
    mockPolicyAndTeam(policyRow({ leads_assign_own_team_only: undefined }));
    expect(await getAssigneesOutsideOwnTeamInProject("user-1", "project-1", [OUTSIDER])).toEqual([]);
  });

  it("fails closed when the team cannot be read", async () => {
    query.mockReset();
    query.mockResolvedValueOnce({ rows: [policyRow()] });
    query.mockRejectedValueOnce(new Error("db down"));
    expect(await getAssigneesOutsideOwnTeamInProject("user-1", "project-1", [LEAD, REPORT])).toEqual([REPORT]);
  });

  it("bulk: refuses a member outside the team in the project of any of the tasks", async () => {
    mockPolicyAndTeam(policyRow());
    expect(await getAssigneesOutsideOwnTeamForTasks("user-1", ["task-1", "task-2"], [REPORT, OUTSIDER])).toEqual([OUTSIDER]);
    query.mockReset();
    query.mockResolvedValueOnce({ rows: [] });
    expect(await getAssigneesOutsideOwnTeamForTasks("user-1", ["unknown"], [REPORT])).toEqual([REPORT]);
  });

  it("does not query anything when nobody is being assigned", async () => {
    query.mockReset();
    expect(await getAssigneesOutsideOwnTeamForTask("user-1", "task-1", [])).toEqual([]);
    expect(await getAssigneesOutsideOwnTeamForTasks("user-1", ["task-1"], [])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it("sends the assignable members with the project flags (null when not limited)", async () => {
    mockPolicyAndTeam(policyRow());
    expect((await getTaskFieldPermissionFlags("user-1", "project-1")).assignable_team_member_ids).toEqual([
      LEAD,
      REPORT,
      INDIRECT_REPORT,
    ]);
    mockPolicyAndTeam(policyRow({ is_admin_or_owner: true }));
    const flags = await getTaskFieldPermissionFlags("user-1", "project-1");
    expect(flags.assignable_team_member_ids).toBeNull();
    expect(flags.leads_assign_own_team_only).toBe(true);
  });

  it("reads assignee ids from ids and from member objects", () => {
    expect(toAssigneeIds(["a", { team_member_id: "b" }, { id: "c" }, null, 5, "a"])).toEqual(["a", "b", "c"]);
    expect(toAssigneeIds("a")).toEqual(["a"]);
    expect(toAssigneeIds(undefined)).toEqual([]);
  });

  it("has a message for the refusal", async () => {
    expect(await getRestrictionMessage("user-1", TASK_RESTRICTION_CODES.ASSIGNEE_OUTSIDE_TEAM)).toBe(
      "You can only assign tasks to members of your own team"
    );
  });
});
