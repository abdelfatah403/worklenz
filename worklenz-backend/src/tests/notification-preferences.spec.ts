jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/io", () => ({ IO: { emit: jest.fn(), emitToRoom: jest.fn() } }));

import db from "../config/db";
import NotificationController from "../controllers/notification-controller";
import { getUsersWanting, isNotificationChoice } from "../services/notifications/notification-preferences";
import { NotificationsService } from "../services/notifications/notifications.service";
import { IO } from "../shared/io";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const query = db.query as jest.Mock;
const emit = IO.emitToRoom as jest.Mock;
const settle = () => new Promise(resolve => setImmediate(resolve));
const receiver = { receiver_socket_id: "", receiver_user_id: "u1", team: "T", team_id: "t1", message: "Hi" };

beforeEach(() => {
  query.mockReset();
  emit.mockReset();
});

describe("which notifications can be switched off", () => {
  it("knows its kinds, and that some never send an email", () => {
    expect(isNotificationChoice("taskComments", "email")).toBe(true);
    expect(isNotificationChoice("chatProject", "app")).toBe(true);
    expect(isNotificationChoice("chatProject", "email")).toBe(false);
    for (const kind of ["nope", "toString", "__proto__", null]) expect(isNotificationChoice(kind, "app")).toBe(false);
  });

  it("refuses anything else", async () => {
    const res = createMockResponse();
    for (const body of [{ kind: "nope", channel: "app", enabled: true }, { kind: "nudges", channel: "app", enabled: "no" }]) {
      await NotificationController.updatePreference(createMockRequest({ user: { id: "u1", team_id: "t1" }, body }), res as any);
      expect(res.statusCode).toBe(400);
    }
    expect(query).not.toHaveBeenCalled();
  });
});

describe("getUsersWanting", () => {
  it("leaves out who switched it off", async () => {
    query.mockResolvedValue(createQueryResult([{ user_id: "b" }]));
    expect([...(await getUsersWanting("taskComments", "email", "t1", ["a", "b", null, "a"]))]).toEqual(["a"]);
  });

  it("keeps everyone when it can't be read", async () => {
    query.mockRejectedValue(new Error("down"));
    expect([...(await getUsersWanting("taskComments", "email", "t1", ["a"]))]).toEqual(["a"]);
  });
});

describe("live notifications", () => {
  it("are shown unless switched off", async () => {
    query.mockResolvedValueOnce(createQueryResult([{ allowed: false }])).mockResolvedValueOnce(createQueryResult([{ allowed: true }]));
    NotificationsService.sendNotification({ ...receiver, notification_type_key: "COMMENT_ADDED" });
    await settle();
    expect(emit).not.toHaveBeenCalled();
    NotificationsService.sendNotification({ ...receiver, notification_type_key: "COMMENT_ADDED" });
    await settle();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("without a kind are always shown", () => {
    NotificationsService.sendNotification(receiver);
    expect(emit).toHaveBeenCalledTimes(1);
  });
});
