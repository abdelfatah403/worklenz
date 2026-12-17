/**
 * Home > Needs you, Projects, Time this week, Team today and Waiting on others. They show other
 * people's work, so what matters most is who gets to see what, and that reminders don't pile up.
 */
jest.unmock("../shared/home-mentions");
jest.unmock("../shared/phase-only-access");
jest.unmock("../shared/team-permissions");
jest.unmock("../shared/validation-helpers");
jest.unmock("../controllers/home-widgets-controller");

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));

jest.mock("../services/notifications/notifications.service", () => ({
  __esModule: true,
  NotificationsService: { createNotification: jest.fn() },
}));

jest.mock("../shared/utils", () => ({ __esModule: true, sanitizePlainText: (text: string) => text }));

jest.mock("../shared/assignee-task-scope", () => ({
  __esModule: true,
  buildMultiProjectAssigneeScopeClause: jest.fn().mockReturnValue("/* scope */"),
  isAssigneeScopeSessionExempt: jest.fn().mockReturnValue(false),
}));

import db from "../config/db";
import HomeWidgetsController from "../controllers/home-widgets-controller";
import { NotificationsService } from "../services/notifications/notifications.service";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const createNotification = NotificationsService.createNotification as jest.Mock;
const TASK_ID = "0b0f6c7e-6a51-4c0e-9d0e-2f3b1f1d9a11";
const member = { id: "user-1", name: "Osama", team_id: "team-1", role_name: "Member" };
const lead = { ...member, role_name: "Team Lead" };
const admin = { ...member, role_name: "Admin" };

/** The shared mock has no `set`, which these endpoints use for their cache header. */
const mockResponse = () => Object.assign(createMockResponse(), { set: jest.fn() });

const call = async (
  action: keyof typeof HomeWidgetsController,
  { user = member, query = {}, params = {} }: { user?: typeof member; query?: object; params?: object } = {}
) => {
  const res = mockResponse();
  await (HomeWidgetsController[action] as any)(createMockRequest({ user, query, params } as any), res);
  return res;
};
const lastSql = () => (mockedQuery.mock.calls[0][0] as string).replace(/\s+/g, " ");
const bodyOf = (res: any) => res.send.mock.calls[0][0].body;

beforeEach(() => {
  mockedQuery.mockReset();
  mockedQuery.mockResolvedValue(createQueryResult([]));
  createNotification.mockReset();
});

describe("Needs you", () => {
  it("reads only the caller's own unread comment notifications, from projects they can open", async () => {
    await call("getNeedsYou");
    expect(mockedQuery.mock.calls[0][1]).toEqual(["team-1", "user-1"]);
    expect(lastSql()).toContain("un.user_id = $2");
    expect(lastSql()).toContain("un.read IS FALSE");
    expect(lastSql()).toContain("project_members pm_cl");
    expect(lastSql()).toContain("/* scope */");
  });

  it("returns the comment as plain text with names in place", async () => {
    mockedQuery.mockResolvedValue(
      createQueryResult([{ id: "c1", content: "<p>{0} please check</p>", mentions: [{ index: 0, name: "Osama" }] }])
    );
    expect(bodyOf(await call("getNeedsYou"))).toEqual([{ id: "c1", excerpt: "@Osama please check" }]);
  });

  it("marks a task's comments as read for the caller only, and refuses a bad id", async () => {
    await call("markNeedsYouRead", { params: { taskId: TASK_ID } });
    expect(lastSql()).toContain("WHERE user_id = $2");
    expect(mockedQuery.mock.calls[0][1]).toEqual(["team-1", "user-1", TASK_ID]);

    mockedQuery.mockClear();
    const res = await call("markNeedsYouRead", { params: { taskId: "nope" } });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});

describe("Team today", () => {
  it("never shows a member what others are timing or how late they are", async () => {
    await call("getTeamToday");
    expect(lastSql()).toContain("FALSE AS sees_work");
  });

  it("shows a team lead the work of the people they manage only", async () => {
    await call("getTeamToday", { user: lead });
    expect(lastSql()).toMatch(/team_lead_managed_members WHERE manager_id = .* AS sees_work/);
    expect(lastSql()).not.toContain("TRUE AS sees_work");
  });

  it("shows owners and admins everyone", async () => {
    await call("getTeamToday", { user: admin });
    expect(lastSql()).toContain("TRUE AS sees_work");
  });

  it("includes the caller and the whole team for the My Team page, still hiding others' work from members", async () => {
    await call("getTeamToday", { query: { scope: "team" } });
    expect(lastSql()).not.toContain("member.user_id <> $2");
    expect(lastSql()).toContain("(FALSE OR member.user_id = $2) AS sees_work");
    expect(lastSql()).toContain("LIMIT 500");
  });
});

describe("Time this week", () => {
  it("returns the caller's logs and the planned hours", async () => {
    const logs = [{ day: "2026-12-14", project_id: "p1", seconds: 3600 }];
    mockedQuery
      .mockResolvedValueOnce(createQueryResult(logs))
      .mockResolvedValueOnce(createQueryResult([{ seconds: 144000 }]));
    const body = bodyOf(await call("getTimeWeek", { query: { time_zone: "UTC" } }));
    expect(body).toMatchObject({ planned_seconds: 144000, logs });
    expect(lastSql()).toContain("twl.user_id = $2");
  });

  it("works for a team without working days set up", async () => {
    expect(bodyOf(await call("getTimeWeek"))).toMatchObject({ planned_seconds: 0, logs: [] });
  });
});

describe("Waiting on others", () => {
  const waitingTask = (extra = {}) => ({
    id: TASK_ID,
    name: "Send the photos",
    project_id: "project-1",
    is_nudged: false,
    people: [
      { team_member_id: "m2", user_id: "user-2", name: "Sara", avatar_url: null },
      { team_member_id: "m3", user_id: null, name: "Invited", avatar_url: null },
    ],
    ...extra,
  });

  it("leaves out tasks the caller is on", async () => {
    await call("getWaiting");
    expect(lastSql()).toMatch(/AND NOT EXISTS\(SELECT 1 FROM tasks_assignees WHERE task_id = t\.id AND team_member_id/);
  });

  it("reminds everyone on the task who has an account", async () => {
    mockedQuery.mockResolvedValue(createQueryResult([waitingTask()]));
    const res = await call("nudge", { params: { taskId: TASK_ID } });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(createNotification).toHaveBeenCalledTimes(1);
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-2", taskId: TASK_ID, notificationTypeKey: "TASK_NUDGE" })
    );
  });

  it("sends nothing when a reminder already went out today", async () => {
    mockedQuery.mockResolvedValue(createQueryResult([waitingTask({ is_nudged: true })]));
    await call("nudge", { params: { taskId: TASK_ID } });
    expect(createNotification).not.toHaveBeenCalled();
  });

  it("refuses a task the caller is not waiting for", async () => {
    expect((await call("nudge", { params: { taskId: TASK_ID } })).status).toHaveBeenCalledWith(404);
    expect((await call("nudge", { params: { taskId: "nope" } })).status).toHaveBeenCalledWith(404);
    expect(createNotification).not.toHaveBeenCalled();
  });
});
