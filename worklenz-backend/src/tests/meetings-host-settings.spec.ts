jest.unmock("../services/meetings/meetings.service");
jest.unmock("../controllers/meetings-controller");
jest.unmock("../shared/validation-helpers");

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/io", () => ({ IO: { emitToRoom: jest.fn() } }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../services/meetings/livekit.service", () => ({
  __esModule: true,
  ALL_PUBLISH_SOURCES: ["camera", "microphone", "screen_share", "screen_share_audio"],
  default: {
    isConfigured: jest.fn(() => true),
    setPublishSources: jest.fn(async () => 1),
    generateRoomToken: jest.fn(async () => "jwt"),
    getWsUrl: () => "wss://lk",
  },
}));

import db from "../config/db";
import LiveKitService from "../services/meetings/livekit.service";
import MeetingsService, { publishSourcesFor } from "../services/meetings/meetings.service";
import MeetingsController from "../controllers/meetings-controller";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

const query = db.query as jest.Mock;
const livekit = LiveKitService as unknown as {
  isConfigured: jest.Mock;
  setPublishSources: jest.Mock;
  generateRoomToken: jest.Mock;
};
const MEETING = "11111111-1111-4111-8111-111111111111";
const HOST = "22222222-2222-4222-8222-222222222222";
const GUEST = "33333333-3333-4333-8333-333333333333";
const future = new Date(Date.now() + 3600_000).toISOString();
const room = { id: MEETING, team_id: "t", admin_user_id: HOST, title: "Sync", livekit_room_name: "r", expires_at: future };
const allOn = { team_auto_admit: false, allow_unmute: true, allow_screen_share: true, allow_chat: true };

describe("meeting host settings", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    query.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("works out what non-hosts may publish", () => {
    expect(publishSourcesFor({ allow_unmute: true, allow_screen_share: true })).toEqual([
      "camera",
      "microphone",
      "screen_share",
      "screen_share_audio",
    ]);
    expect(publishSourcesFor({ allow_unmute: false, allow_screen_share: false })).toEqual(["camera"]);
  });

  it("lets only the host change settings and applies unmute to the live room", async () => {
    query
      .mockResolvedValueOnce({ rows: [room] })
      .mockResolvedValueOnce({ rows: [{ ...allOn, allow_unmute: false }] });
    await expect(MeetingsService.setRoomSettings(MEETING, HOST, { allow_unmute: false })).resolves.toMatchObject({
      allow_unmute: false,
    });
    expect(query.mock.calls[1][0]).toContain("SET allow_unmute = $2");
    expect(livekit.setPublishSources).toHaveBeenCalledWith("r", ["camera", "screen_share", "screen_share_audio"], {
      exceptUserId: HOST,
    });

    query.mockResolvedValueOnce({ rows: [room] });
    await expect(MeetingsService.setRoomSettings(MEETING, GUEST, { allow_chat: false })).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("does not touch the live room for a chat-only change", async () => {
    query.mockResolvedValueOnce({ rows: [room] }).mockResolvedValueOnce({ rows: [{ ...allOn, allow_chat: false }] });
    await MeetingsService.setRoomSettings(MEETING, HOST, { allow_chat: false });
    expect(livekit.setPublishSources).not.toHaveBeenCalled();
  });

  it("lets a teammate straight in when the host allows it", async () => {
    query
      .mockResolvedValueOnce({ rows: [{ ...room, locked: false, team_auto_admit: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ 1: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: "req" }] });
    await expect(MeetingsService.requestToJoin(MEETING, "t", GUEST)).resolves.toEqual({
      status: "approved",
      requestId: "req",
    });
    expect(query.mock.calls[3][0]).toContain("'approved'");
  });

  it("still makes someone outside the team knock", async () => {
    query
      .mockResolvedValueOnce({ rows: [{ ...room, locked: false, team_auto_admit: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "req", status: "pending", requested_at: future }] })
      .mockResolvedValueOnce({ rows: [{ user_name: "Guest" }] });
    await expect(MeetingsService.requestToJoin(MEETING, "t", GUEST)).resolves.toEqual({
      status: "pending",
      requestId: "req",
    });
  });

  it("extends by an allowed step and refuses past the limit", async () => {
    await expect(MeetingsService.extendMeeting(MEETING, HOST, 45)).rejects.toMatchObject({ statusCode: 400 });

    query.mockResolvedValueOnce({ rows: [room] }).mockResolvedValueOnce({ rows: [{ expires_at: future, duration_minutes: 90 }] });
    await expect(MeetingsService.extendMeeting(MEETING, HOST, 30)).resolves.toEqual({
      expires_at: future,
      duration_minutes: 90,
    });

    query.mockResolvedValueOnce({ rows: [room] }).mockResolvedValueOnce({ rows: [] });
    await expect(MeetingsService.extendMeeting(MEETING, HOST, 30)).rejects.toMatchObject({
      statusCode: 409,
      code: "EXTEND_LIMIT",
    });
  });

  it("gives a guest a token without the mic when unmuting is off", async () => {
    query
      .mockResolvedValueOnce({ rows: [{ ...room, allow_unmute: false, allow_screen_share: true }] })
      .mockResolvedValueOnce({ rows: [{ status: "approved" }] })
      .mockResolvedValueOnce({ rows: [{ name: "Guest" }] });
    await MeetingsService.getMeetingToken(MEETING, "t", { id: GUEST, name: "Guest" } as any);
    expect(livekit.generateRoomToken.mock.calls[0][0].publishSources).toEqual([
      "camera",
      "screen_share",
      "screen_share_audio",
    ]);
  });

  it("lets the host let one person talk", async () => {
    query.mockResolvedValueOnce({ rows: [room] }).mockResolvedValueOnce({ rows: [{ allow_unmute: false, allow_screen_share: false }] });
    await MeetingsService.allowParticipantMic({ meetingId: MEETING, adminUserId: HOST, targetUserId: GUEST, allow: true });
    expect(livekit.setPublishSources).toHaveBeenCalledWith("r", ["camera", "microphone"], { onlyUserId: GUEST });
  });

  it("rejects settings that are not true or false", async () => {
    const res = createMockResponse();
    await (MeetingsController.setRoomSettings as any)(
      createMockRequest({ user: { id: HOST, team_id: "t" }, params: { id: MEETING }, body: { allow_chat: "no" } } as any),
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
  });
});
