/** A muted chat only notifies someone when a message mentions them. Database and notifications are mocked. */
jest.unmock("../shared/validation-helpers");
jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/project-chat-access", () => ({
  buildManagesProjectMemberSql: jest.fn(() => "TRUE"),
  getProjectChatParticipants: jest.fn(),
}));
jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: { createProjectChatNotification: jest.fn(), createNotification: jest.fn(), sendNotification: jest.fn() },
}));
jest.mock("../shared/io", () => ({ IO: { emit: jest.fn(), emitToRoom: jest.fn() } }));
jest.mock("../shared/url-extractor", () => ({ syncProjectCommentLinks: jest.fn(), deleteCommentLinks: jest.fn(), extractUrls: jest.fn(() => []) }));

import db from "../config/db";
import ProjectCommentsController from "../controllers/project-comments-controller";
import TeamChatsController from "../controllers/team-chats-controller";
import { NotificationsService } from "../services/notifications/notifications.service";
import { TeamChatService } from "../services/team-chat/team-chat.service";
import { getProjectChatParticipants } from "../shared/project-chat-access";
import { createMockResponse } from "./utils/express-mock";

const CHAT = "11111111-1111-4111-8111-111111111111";
const AUTHOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MUTED = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LISTENING = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const query = db.query as jest.Mock;
const send = NotificationsService.sendNotification as jest.Mock;
const create = NotificationsService.createProjectChatNotification as jest.Mock;
const request = (body: object) => ({ body, params: { id: CHAT }, user: { id: AUTHOR, team_id: "team", name: "Author" } }) as never;

beforeEach(() => {
  jest.restoreAllMocks();
  [query, send, create].forEach(mock => mock.mockReset());
  query.mockImplementation(async (sql: string) => {
    if (sql.includes("inbox_chat_flags")) return { rows: [{ user_id: MUTED }], rowCount: 1 };
    if (sql.includes("create_project_comment")) return { rows: [{ comment: { id: "m1", created_at: "now" } }], rowCount: 1 };
    if (sql.includes("project_color")) return { rows: [{ id: MUTED }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

describe("personal and group chats", () => {
  const post = async (mentions: object[]) => {
    jest.spyOn(TeamChatService, "getActiveMembers").mockResolvedValue([AUTHOR, MUTED, LISTENING].map(id => ({ id, name: "N" })));
    jest.spyOn(TeamChatService, "createMessage").mockResolvedValue("m1");
    jest.spyOn(TeamChatService, "getMessage").mockResolvedValue({ content: "hi", mentions: [], attachments: [] } as never);
    const res = createMockResponse() as any;
    res.locals = { teamChat: { id: CHAT, type: "group", name: "G" }, chat: { id: CHAT, type: "group", name: "G" } };
    await TeamChatsController.createMessage(request({ content: "hi @N", mentions }), res);
    return send.mock.calls.map(([options]) => options.receiver_user_id);
  };

  it("skips whoever muted the chat", async () => expect(await post([])).toEqual([LISTENING]));
  it("unless they are mentioned", async () => expect(await post([{ id: MUTED, name: "N" }])).toEqual([MUTED, LISTENING]));
});

describe("project chats", () => {
  const post = async (mentions: object[]) => {
    (getProjectChatParticipants as jest.Mock).mockResolvedValue(
      [AUTHOR, MUTED, LISTENING].map(id => ({ id, is_project_member: true, receives_all_messages: true }))
    );
    await ProjectCommentsController.create(request({ project_id: CHAT, content: "hi @N", mentions }), createMockResponse() as never);
  };

  it("skips whoever muted the chat", async () => {
    await post([]);
    expect(create.mock.calls.map(([options]) => options.userId)).toEqual([LISTENING]);
    expect(send).not.toHaveBeenCalled();
  });

  it("still sends them the mention", async () => {
    await post([{ id: MUTED, name: "N" }]);
    expect(create.mock.calls.map(([options]) => options.userId)).toEqual([LISTENING]);
    expect(send.mock.calls.map(([options]) => options.receiver_user_id)).toEqual([MUTED]);
  });
});
