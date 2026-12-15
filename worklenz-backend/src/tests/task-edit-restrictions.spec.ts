/**
 * Unit tests (mocked database) for the member field restrictions, the subtasks-done gate and the approval
 * rules. The same rules run against a real database in __tests__/task-edit-restrictions.integration.test.ts.
 */
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/i18n-helper", () => ({
  I18nHelper: {
    getUserLanguage: jest.fn().mockResolvedValue("en"),
    translate: jest.fn((key: string) => key),
  },
}));

import db from "../config/db";
import { I18nHelper } from "../shared/i18n-helper";
import {
  canChangeApprovalTo,
  changesPriorityOrPhase,
  clearRestrictedCreationFields,
  getDoneBlockerFromState,
  getDoneBlockers,
  getProjectTaskPolicy,
  getRestrictionMessage,
  getTaskApprovalRights,
  IDoneGateState,
  isMemberFieldEditRestrictedForTasks,
  ITaskApprovalRights,
  pickDoneBlocker,
  TASK_RESTRICTION_CODES,
  TaskApprovalState,
} from "../shared/task-edit-restrictions";

const query = db.query as jest.Mock;

const policyRow = (overrides: Record<string, unknown> = {}) => ({
  members_cannot_edit_fields: true,
  require_approval: true,
  require_subtasks_done: true,
  team_member_id: "tm-1",
  is_guest: false,
  is_admin_or_owner: false,
  is_team_lead: false,
  has_reports: false,
  is_project_manager: false,
  ...overrides,
});

const approvalRow = (overrides: Record<string, unknown> = {}) => ({
  id: "task-1",
  project_id: "project-1",
  approval_state: "none",
  is_subtask: false,
  team_member_id: "tm-1",
  is_guest: false,
  is_admin_or_owner: false,
  is_project_manager: false,
  is_assignee: false,
  min_level: null,
  max_level: null,
  is_top_of_chain: false,
  has_head_title: false,
  is_phase_team_lead: false,
  ...overrides,
});

const gateState = (overrides: Partial<IDoneGateState> = {}): IDoneGateState => ({
  taskId: "task-1",
  isSubtask: false,
  isDone: false,
  openSubtasks: 0,
  totalSubtasks: 0,
  approvalState: "none",
  requireApproval: true,
  requireSubtasksDone: true,
  ...overrides,
});

beforeEach(() => {
  query.mockReset();
});

describe("who is restricted (A)", () => {
  const restrictedFor = async (row: Record<string, unknown> | undefined) => {
    query.mockResolvedValueOnce({ rows: row ? [row] : [] });
    return (await getProjectTaskPolicy("user-1", "project-1")).isFieldRestricted;
  };

  it("a plain Member is restricted", async () => {
    expect(await restrictedFor(policyRow())).toBe(true);
  });

  it.each([
    ["Owner / Admin", { is_admin_or_owner: true }],
    ["Team Lead", { is_team_lead: true }],
    ["Head (someone reports to them)", { has_reports: true }],
    ["Project Manager", { is_project_manager: true }],
  ])("%s is not restricted", async (_name, overrides) => {
    expect(await restrictedFor(policyRow(overrides))).toBe(false);
  });

  it("a guest is restricted even with a manager access level or reports", async () => {
    expect(await restrictedFor(policyRow({ is_guest: true, is_project_manager: true, has_reports: true, is_team_lead: true }))).toBe(true);
  });

  it("nobody is restricted when the setting is off", async () => {
    expect(await restrictedFor(policyRow({ members_cannot_edit_fields: false }))).toBe(false);
  });

  it("fails closed: unknown project, no user, or a database error", async () => {
    expect(await restrictedFor(undefined)).toBe(true);
    expect((await getProjectTaskPolicy(null, "project-1")).isFieldRestricted).toBe(true);
    query.mockRejectedValueOnce(new Error("db down"));
    expect((await getProjectTaskPolicy("user-1", "project-1")).isFieldRestricted).toBe(true);
  });

  it("bulk: restricted when restricted on the project of any of the tasks", async () => {
    query.mockResolvedValueOnce({ rows: [policyRow({ is_project_manager: true }), policyRow()] });
    expect(await isMemberFieldEditRestrictedForTasks("user-1", ["a", "b"])).toBe(true);
    query.mockResolvedValueOnce({ rows: [policyRow({ is_project_manager: true })] });
    expect(await isMemberFieldEditRestrictedForTasks("user-1", ["a"])).toBe(false);
    expect(await isMemberFieldEditRestrictedForTasks("user-1", [])).toBe(false);
    query.mockResolvedValueOnce({ rows: [] });
    expect(await isMemberFieldEditRestrictedForTasks("user-1", ["unknown"])).toBe(true);
  });
});

describe("creation by a restricted Member", () => {
  it("drops dates, assignees and labels, keeps priority and phase", async () => {
    query.mockResolvedValueOnce({ rows: [policyRow()] });
    const body: Record<string, unknown> = {
      name: "Task",
      start_date: "2031-01-01",
      end: "2031-01-02",
      assignees: ["tm-2"],
      labels: ["x"],
      assignee_id: "tm-2",
      priority_id: "p-high",
      phase_id: "phase-1",
    };
    expect(await clearRestrictedCreationFields("user-1", "project-1", body)).toBe(true);
    expect(body).toEqual({
      name: "Task",
      start_date: null,
      end: null,
      assignees: [],
      labels: [],
      assignee_id: null,
      priority_id: "p-high",
      phase_id: "phase-1",
    });
  });

  it("leaves the body of a lead untouched", async () => {
    query.mockResolvedValueOnce({ rows: [policyRow({ is_team_lead: true })] });
    const body: Record<string, unknown> = { end_date: "2031-01-02", assignees: ["tm-2"] };
    expect(await clearRestrictedCreationFields("user-1", "project-1", body)).toBe(false);
    expect(body).toEqual({ end_date: "2031-01-02", assignees: ["tm-2"] });
  });
});

describe("drag payloads", () => {
  it("only a real priority or phase change counts", async () => {
    query.mockResolvedValue({ rows: [{ id: "t1", priority_id: "p1", phase_id: "ph1" }] });
    expect(await changesPriorityOrPhase([{ task_id: "t1", priority_id: "p1" }])).toBe(false);
    expect(await changesPriorityOrPhase([{ task_id: "t1", priority_id: "p2" }])).toBe(true);
    expect(await changesPriorityOrPhase([{ task_id: "t1", phase_id: "ph2" }])).toBe(true);
    expect(await changesPriorityOrPhase([{ task_id: "unknown", phase_id: "ph1" }])).toBe(true);
    query.mockReset();
    expect(await changesPriorityOrPhase([{ task_id: "t1" }])).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("done gate (B, B2)", () => {
  it("subtasks are checked first, then the approval", () => {
    expect(getDoneBlockerFromState(gateState({ openSubtasks: 2, totalSubtasks: 5, approvalState: "head_approved" }))).toMatchObject({
      reason: "subtasks",
      openSubtasks: 2,
      totalSubtasks: 5,
    });
    expect(getDoneBlockerFromState(gateState({ openSubtasks: 1, totalSubtasks: 1 }))?.reason).toBe("subtasks");
    expect(getDoneBlockerFromState(gateState({ totalSubtasks: 3 }))?.reason).toBe("approval");
    expect(getDoneBlockerFromState(gateState({ totalSubtasks: 3, approvalState: "team_lead_approved" }))).toBeNull();
  });

  it.each<TaskApprovalState>(["none", "pending", "rejected"])("approval state %s blocks", state => {
    expect(getDoneBlockerFromState(gateState({ approvalState: state }))?.reason).toBe("approval");
  });

  it("settings off, subtasks, and tasks that are already done are not gated", () => {
    expect(getDoneBlockerFromState(gateState({ requireApproval: false }))).toBeNull();
    expect(getDoneBlockerFromState(gateState({ requireSubtasksDone: false, openSubtasks: 2, approvalState: "head_approved" }))).toBeNull();
    expect(getDoneBlockerFromState(gateState({ isSubtask: true }))).toBeNull();
    expect(getDoneBlockerFromState(gateState({ isSubtask: true, openSubtasks: 1 }))?.reason).toBe("subtasks");
    expect(getDoneBlockerFromState(gateState({ isDone: true, openSubtasks: 4 }))).toBeNull();
    expect(getDoneBlockerFromState(gateState({ openSubtasks: 0 }), { ignoreApproval: true })).toBeNull();
  });

  it("a status that is not done is never gated; an error fails closed", async () => {
    query.mockResolvedValueOnce({ rows: [] }); // not a done status
    expect(await getDoneBlockers(["t1"], "status-doing")).toEqual([]);
    expect(await getDoneBlockers([], "status-done")).toEqual([]);
    query.mockRejectedValueOnce(new Error("db down"));
    expect(await getDoneBlockers(["t1"], "status-done")).toHaveLength(1);
  });

  it("open subtasks are reported before a missing approval", () => {
    const approval = { taskId: "a", reason: "approval" as const, openSubtasks: 0, totalSubtasks: 0 };
    const subtasks = { taskId: "b", reason: "subtasks" as const, openSubtasks: 1, totalSubtasks: 2 };
    expect(pickDoneBlocker([approval, subtasks])).toBe(subtasks);
    expect(pickDoneBlocker([approval])).toBe(approval);
    expect(pickDoneBlocker([])).toBeNull();
  });
});

describe("who may approve (C)", () => {
  const rightsFor = async (overrides: Record<string, unknown>) => {
    query.mockResolvedValueOnce({ rows: [approvalRow(overrides)] });
    const rights = await getTaskApprovalRights("user-1", "task-1");
    return { teamLead: rights.canTeamLeadApprove, head: rights.canHeadApprove };
  };

  it("a plain Member never approves", async () => {
    expect(await rightsFor({})).toEqual({ teamLead: false, head: false });
  });

  it("the direct Team Lead gives the Team Lead approval only", async () => {
    expect(await rightsFor({ min_level: 1, max_level: 1 })).toEqual({ teamLead: true, head: false });
  });

  it("the lead above the Team Lead is the Head", async () => {
    expect(await rightsFor({ min_level: 2, max_level: 2 })).toEqual({ teamLead: true, head: true });
    expect(await rightsFor({ min_level: 1, max_level: 3 })).toEqual({ teamLead: true, head: true });
  });

  it("the direct lead is the Head only at the top of the chain with a Head title", async () => {
    expect(await rightsFor({ min_level: 1, max_level: 1, is_top_of_chain: true, has_head_title: true })).toEqual({ teamLead: true, head: true });
    expect(await rightsFor({ min_level: 1, max_level: 1, is_top_of_chain: true })).toEqual({ teamLead: true, head: false });
    expect(await rightsFor({ min_level: 1, max_level: 1, has_head_title: true })).toEqual({ teamLead: true, head: false });
  });

  it("the Team Lead assigned to the task's phase gives the Team Lead approval", async () => {
    expect(await rightsFor({ is_phase_team_lead: true })).toEqual({ teamLead: true, head: false });
  });

  it("Project Managers, Admins and Owners give both, on their own tasks too", async () => {
    expect(await rightsFor({ is_project_manager: true, is_assignee: true })).toEqual({ teamLead: true, head: true });
    expect(await rightsFor({ is_admin_or_owner: true, is_assignee: true })).toEqual({ teamLead: true, head: true });
  });

  it("any Team Lead or Head gives the Team Lead approval: in the chain or not, assigned or not", async () => {
    expect(await rightsFor({ is_team_lead: true })).toEqual({ teamLead: true, head: false });
    expect(await rightsFor({ has_reports: true })).toEqual({ teamLead: true, head: false });
    expect(await rightsFor({ is_team_lead: true, is_assignee: true })).toEqual({ teamLead: true, head: false });
    expect(await rightsFor({ is_team_lead: true, is_guest: true })).toEqual({ teamLead: false, head: false });
  });

  it("nobody else approves a task they are assigned to; guests never", async () => {
    expect(await rightsFor({ min_level: 2, max_level: 2, is_assignee: true })).toEqual({ teamLead: false, head: false });
    expect(await rightsFor({ min_level: 1, max_level: 1, is_guest: true })).toEqual({ teamLead: false, head: false });
    expect(await rightsFor({ is_admin_or_owner: true, is_subtask: true })).toEqual({ teamLead: true, head: true });
    expect(await rightsFor({ is_guest: true, is_project_manager: true })).toEqual({ teamLead: false, head: false });
    expect(await rightsFor({ team_member_id: null, min_level: 1, max_level: 1 })).toEqual({ teamLead: false, head: false });
  });

  it("which change each right allows", () => {
    const rights = (overrides: Partial<ITaskApprovalRights>): ITaskApprovalRights => ({
      canTeamLeadApprove: false,
      canHeadApprove: false,
      approvalState: "none",
      isSubtask: false,
      projectId: "project-1",
      ...overrides,
    });
    const teamLead = rights({ canTeamLeadApprove: true });
    expect(canChangeApprovalTo(teamLead, "team_lead_approved")).toBe(true);
    expect(canChangeApprovalTo(teamLead, "pending")).toBe(true);
    expect(canChangeApprovalTo(teamLead, "rejected")).toBe(true);
    expect(canChangeApprovalTo(teamLead, "head_approved")).toBe(false);
    // A Team Lead cannot undo a Head approval.
    expect(canChangeApprovalTo(rights({ canTeamLeadApprove: true, approvalState: "head_approved" }), "none")).toBe(false);
    const head = rights({ canTeamLeadApprove: true, canHeadApprove: true, approvalState: "head_approved" });
    expect(canChangeApprovalTo(head, "none")).toBe(true);
    expect(canChangeApprovalTo(rights({ canHeadApprove: true }), "head_approved")).toBe(true);
    expect(canChangeApprovalTo(rights({}), "pending")).toBe(false);
    // Subtasks follow the same rules as parent tasks.
    expect(canChangeApprovalTo(rights({ canTeamLeadApprove: true, canHeadApprove: true, isSubtask: true }), "pending")).toBe(true);
    expect(canChangeApprovalTo(rights({ isSubtask: true }), "pending")).toBe(false);
  });
});

describe("messages", () => {
  it("uses the translation of the user's language, with the numbers", async () => {
    (I18nHelper.getUserLanguage as jest.Mock).mockResolvedValueOnce("de");
    (I18nHelper.translate as jest.Mock).mockImplementationOnce(
      (_key: string, _locale: string, params: { open: number; total: number }) => `Erst Unteraufgaben (${params.open}/${params.total})`
    );
    expect(await getRestrictionMessage("user-1", TASK_RESTRICTION_CODES.SUBTASKS_OPEN, { open: 2, total: 5 })).toBe(
      "Erst Unteraufgaben (2/5)"
    );
    expect(I18nHelper.translate).toHaveBeenCalledWith("notifications:taskSubtasksOpen", "de", { open: 2, total: 5 });
  });

  it("falls back to English when the key is missing", async () => {
    expect(await getRestrictionMessage("user-1", TASK_RESTRICTION_CODES.SUBTASKS_OPEN, { open: 2, total: 5 })).toBe(
      "Finish all subtasks first (2 of 5 still open)"
    );
    expect(await getRestrictionMessage("user-1", TASK_RESTRICTION_CODES.APPROVAL_REQUIRED)).toBe("Needs Team Lead or Head approval");
    expect(await getRestrictionMessage("user-1", TASK_RESTRICTION_CODES.FIELD_RESTRICTED)).toBe(
      "Only team leads and managers can change this"
    );
  });
});
