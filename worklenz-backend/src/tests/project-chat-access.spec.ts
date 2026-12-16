/**
 * Who takes part in a project's chat: the middleware that lets Team Leads of project members in, and the
 * participants query. Database access is mocked; the real queries run in the integration environment.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));

const mockVerifyProject = jest.fn();
jest.mock("../middlewares/verify-project-access", () => ({
  __esModule: true,
  default: jest.fn(() => mockVerifyProject),
}));

jest.mock("../shared/project-access-overrides", () => ({
  ACCESS_OVERRIDE_LEVELS: { WHOLE_PROJECT: "whole_project", PHASES: "phases", TASKS: "tasks", NONE: "none" },
  resolveUserOverrideLevel: jest.fn(),
}));

jest.mock("../shared/project-role-permissions", () => ({
  getProjectRolePermissionsForPairs: jest.fn(),
  userProjectKey: (userId: string, projectId: string) => `${userId}:${projectId}`,
}));

import db from "../config/db";
import verifyProjectChatAccess from "../middlewares/verify-project-chat-access";
import { resolveUserOverrideLevel } from "../shared/project-access-overrides";
import { getProjectRolePermissionsForPairs } from "../shared/project-role-permissions";
import {
  getCommentChatUserIds,
  getProjectChatParticipants,
  isManagingTeamLeadOfProject,
} from "../shared/project-chat-access";

const query = db.query as jest.Mock;
const resolveOverride = resolveUserOverrideLevel as jest.Mock;
const getPermissions = getProjectRolePermissionsForPairs as jest.Mock;

const PROJECT_ID = "11111111-1111-1111-1111-111111111111";

const allowView = (...userIds: string[]) =>
  getPermissions.mockResolvedValue(new Map(userIds.map(id => [`${id}:${PROJECT_ID}`, ["view_project"]])));

const createRequest = (user: Record<string, unknown>) =>
  ({ user, params: { id: PROJECT_ID }, body: {}, query: {} }) as never;

beforeEach(() => {
  jest.clearAllMocks();
  resolveOverride.mockResolvedValue(null);
});

describe("isManagingTeamLeadOfProject", () => {
  it("is true for a Team Lead who manages a project member", async () => {
    query.mockResolvedValue({ rowCount: 1, rows: [{}] });
    await expect(isManagingTeamLeadOfProject("user", "team", PROJECT_ID)).resolves.toBe(true);
    expect(query.mock.calls[0][0]).toContain("team_lead_managed_members");
  });

  it("is false when they manage nobody on the project", async () => {
    query.mockResolvedValue({ rowCount: 0, rows: [] });
    await expect(isManagingTeamLeadOfProject("user", "team", PROJECT_ID)).resolves.toBe(false);
  });

  it("is false when an Owner/Admin denied them the project with a 'none' access override", async () => {
    query.mockResolvedValue({ rowCount: 1, rows: [{}] });
    resolveOverride.mockResolvedValue("none");
    await expect(isManagingTeamLeadOfProject("user", "team", PROJECT_ID)).resolves.toBe(false);
  });

  it("is false without a user, team or project", async () => {
    await expect(isManagingTeamLeadOfProject(null, "team", PROJECT_ID)).resolves.toBe(false);
    await expect(isManagingTeamLeadOfProject("user", undefined, PROJECT_ID)).resolves.toBe(false);
    await expect(isManagingTeamLeadOfProject("user", "team", null)).resolves.toBe(false);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("verifyProjectChatAccess", () => {
  it("lets a managing Team Lead in without running the project membership check", async () => {
    query.mockResolvedValue({ rowCount: 1, rows: [{}] });
    const next = jest.fn();

    await verifyProjectChatAccess("params", "id")(createRequest({ id: "u", team_id: "t" }), {} as never, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(mockVerifyProject).not.toHaveBeenCalled();
  });

  it("hands everyone else to the regular project access check", async () => {
    query.mockResolvedValue({ rowCount: 0, rows: [] });
    const next = jest.fn();
    const req = createRequest({ id: "u", team_id: "t" });
    const res = {} as never;

    await verifyProjectChatAccess("params", "id")(req, res, next);

    expect(mockVerifyProject).toHaveBeenCalledWith(req, res, next);
    expect(next).not.toHaveBeenCalled();
  });

  it("goes straight to the regular check for Owners and Admins, and when the lookup fails", async () => {
    const next = jest.fn();
    await verifyProjectChatAccess("params", "id")(createRequest({ id: "u", team_id: "t", owner: true }), {} as never, next);
    await verifyProjectChatAccess("params", "id")(createRequest({ id: "u", team_id: "t", is_admin: true }), {} as never, next);
    expect(query).not.toHaveBeenCalled();
    expect(mockVerifyProject).toHaveBeenCalledTimes(2);

    query.mockRejectedValue(new Error("db down"));
    await verifyProjectChatAccess("params", "id")(createRequest({ id: "u", team_id: "t" }), {} as never, next);
    expect(mockVerifyProject).toHaveBeenCalledTimes(3);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("getProjectChatParticipants", () => {
  it("selects members, Owners/Admins and managing Team Leads, and leaves out 'none' overrides", async () => {
    query.mockResolvedValue({ rows: [{ team_id: "team", id: "a", receives_all_messages: true }] });
    allowView("a");

    await expect(getProjectChatParticipants(PROJECT_ID)).resolves.toEqual([{ id: "a", receives_all_messages: true }]);

    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual([PROJECT_ID]);
    expect(sql).toContain("flags.is_project_member");
    expect(sql).toContain("flags.is_managing_team_lead");
    expect(sql).toContain("r.owner IS TRUE");
    expect(sql).toContain("r.admin_role IS TRUE");
    expect(sql).toContain("pao.level = 'none'");
    expect(sql).toContain("tm.active = TRUE");
  });

  it("leaves out people whose role can't view the project, except managing Team Leads", async () => {
    query.mockResolvedValue({
      rows: [
        { team_id: "team", id: "viewer", is_managing_team_lead: false },
        { team_id: "team", id: "blocked", is_managing_team_lead: false },
        { team_id: "team", id: "lead", is_managing_team_lead: true },
      ],
    });
    allowView("viewer");

    const participants = await getProjectChatParticipants(PROJECT_ID);
    expect(participants.map(participant => participant.id)).toEqual(["viewer", "lead"]);
  });
});

describe("getCommentChatUserIds", () => {
  it("returns the distinct user ids of the participants of the comment's project", async () => {
    query
      .mockResolvedValueOnce({ rows: [{ project_id: PROJECT_ID }] })
      .mockResolvedValueOnce({ rows: [{ id: "u1" }, { id: "u1" }, { id: "u2" }] });
    allowView("u1", "u2");

    await expect(getCommentChatUserIds("comment")).resolves.toEqual(["u1", "u2"]);
  });

  it("returns nothing for an unknown comment", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await expect(getCommentChatUserIds("missing")).resolves.toEqual([]);
  });
});
