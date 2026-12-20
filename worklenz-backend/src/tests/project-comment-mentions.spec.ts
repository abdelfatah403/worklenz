/**
 * Project chat: only members of the project can be mentioned. A mention of anyone else (an Owner/Admin or a
 * Team Lead who is in the chat but not a member, or a made-up id) is dropped before the message is saved, so
 * the "@Name" stays plain text and nobody is notified. Database access and notifications are mocked.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));

jest.mock("../shared/project-chat-access", () => ({
  buildManagesProjectMemberSql: jest.fn(() => "TRUE"),
  getProjectChatParticipants: jest.fn(),
}));

jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: { createProjectChatNotification: jest.fn(), createNotification: jest.fn(), sendNotification: jest.fn() },
}));

jest.mock("../shared/io", () => ({ IO: { emit: jest.fn(), emitToRoom: jest.fn() } }));
jest.mock("../shared/url-extractor", () => ({ syncProjectCommentLinks: jest.fn(), deleteCommentLinks: jest.fn() }));
jest.mock("../shared/storage", () => ({ getRootDir: jest.fn(() => "root"), getPublicUrl: jest.fn() }));
jest.mock("../shared/paddle-utils", () => ({ getFreePlanSettings: jest.fn(), getUsedStorage: jest.fn() }));

import db from "../config/db";
import ProjectCommentsController from "../controllers/project-comments-controller";
import { NotificationsService } from "../services/notifications/notifications.service";
import { getProjectChatParticipants } from "../shared/project-chat-access";
import { createMockResponse } from "./utils/express-mock";

const query = db.query as jest.Mock;
const participants = getProjectChatParticipants as jest.Mock;
const sendNotification = NotificationsService.sendNotification as jest.Mock;

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ADMIN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AUTHOR_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const participant = (id: string, isProjectMember: boolean) => ({
  id,
  team_member_id: `tm-${id}`,
  name: id,
  email: null,
  avatar_url: null,
  socket_id: null,
  role_name: isProjectMember ? "Member" : "Admin",
  is_project_member: isProjectMember,
  is_managing_team_lead: false,
  receives_all_messages: isProjectMember,
});

const post = async (content: string, mentions: Array<{ id: string; name: string }>) => {
  const res = createMockResponse();
  await ProjectCommentsController.create(
    {
      body: { project_id: PROJECT_ID, content, mentions },
      user: { id: AUTHOR_ID, team_id: "team", name: "Author" },
    } as never,
    res as never
  );
  return res;
};

const savedBody = () => JSON.parse(query.mock.calls.find(([sql]) => String(sql).includes("create_project_comment"))?.[1][0]);

beforeEach(() => {
  jest.resetAllMocks();
  participants.mockResolvedValue([
    participant(AUTHOR_ID, true),
    participant(MEMBER_ID, true),
    participant(ADMIN_ID, false),
  ]);
  query.mockImplementation((sql: string) => {
    if (String(sql).includes("create_project_comment")) {
      return Promise.resolve({
        rows: [{ comment: { id: "comment-1", created_at: new Date().toISOString(), project_name: "P", team_name: "T" } }],
      });
    }
    if (String(sql).includes("FROM users")) {
      return Promise.resolve({ rows: [{ id: MEMBER_ID, name: "Member", socket_id: null, project_color: "#000" }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe("project chat mentions", () => {
  it("keeps a mention of a project member", async () => {
    const res = await post("hello @Member", [{ id: MEMBER_ID, name: "Member" }]);

    expect(res.statusCode).toBe(200);
    expect(savedBody().mentions).toEqual([{ id: MEMBER_ID, name: "Member" }]);
    expect(savedBody().content).toContain("{0}");
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0][0]).toMatchObject({ receiver_user_id: MEMBER_ID });
  });

  it("drops a mention of someone who is in the chat but is not a member (an Owner/Admin)", async () => {
    const res = await post("hello @Admin", [{ id: ADMIN_ID, name: "Admin" }]);

    expect(res.statusCode).toBe(200);
    expect(savedBody().mentions).toEqual([]);
    // The text stays as it was typed: no placeholder replaced it.
    expect(savedBody().content).toContain("@Admin");
    expect(savedBody().content).not.toContain("{0}");
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("drops a mention of a user who is not in the project at all", async () => {
    await post("hello @Ghost", [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", name: "Ghost" }]);

    expect(savedBody().mentions).toEqual([]);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("keeps the members of a mixed mention and drops the rest", async () => {
    await post("@Member and @Admin", [
      { id: MEMBER_ID, name: "Member" },
      { id: ADMIN_ID, name: "Admin" },
    ]);

    expect(savedBody().mentions).toEqual([{ id: MEMBER_ID, name: "Member" }]);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });
});
