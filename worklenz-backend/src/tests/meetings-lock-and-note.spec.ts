jest.unmock("../services/meetings/meetings.service");
jest.unmock("../controllers/meetings-controller");
jest.unmock("../shared/validation-helpers");

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/io", () => ({ IO: { emitToRoom: jest.fn() } }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../services/meetings/livekit.service", () => ({ __esModule: true, default: { isConfigured: () => false } }));

import db from "../config/db";
import MeetingsService, { MeetingServiceError } from "../services/meetings/meetings.service";
import MeetingsController from "../controllers/meetings-controller";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

const query = db.query as jest.Mock;
const MEETING = "11111111-1111-4111-8111-111111111111";
const HOST = "22222222-2222-4222-8222-222222222222";
const GUEST = "33333333-3333-4333-8333-333333333333";
const future = new Date(Date.now() + 3600_000).toISOString();
const room = { id: MEETING, team_id: "t", admin_user_id: HOST, title: "Sync", livekit_room_name: "r", expires_at: future };

describe("meeting room lock and waiting note", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    query.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("refuses a new join request while the room is locked", async () => {
    query.mockResolvedValueOnce({ rows: [{ ...room, locked: true }] }).mockResolvedValueOnce({ rows: [] });
    await expect(MeetingsService.requestToJoin(MEETING, "t", GUEST)).rejects.toMatchObject({ statusCode: 423, code: "ROOM_LOCKED" });
  });

  it("still lets someone already let in back into a locked room", async () => {
    query.mockResolvedValueOnce({ rows: [{ ...room, locked: true }] }).mockResolvedValueOnce({ rows: [{ id: "req", status: "approved" }] });
    await expect(MeetingsService.requestToJoin(MEETING, "t", GUEST)).resolves.toEqual({ status: "approved", requestId: "req" });
  });

  it("only the host can lock, and it works without LiveKit", async () => {
    query.mockResolvedValueOnce({ rows: [room] });
    await expect(MeetingsService.setLocked(MEETING, HOST, true)).resolves.toEqual({ locked: true });
    expect(query.mock.calls[1][0]).toContain("SET locked");

    query.mockResolvedValueOnce({ rows: [room] });
    await expect(MeetingsService.setLocked(MEETING, GUEST, true)).rejects.toBeInstanceOf(MeetingServiceError);
  });

  it("cleans the waiting note and clears it when empty", async () => {
    query.mockResolvedValueOnce({ rows: [room] });
    await expect(MeetingsService.setWaitingNote(MEETING, HOST, "  Starting   in 2 min  ")).resolves.toEqual({ waiting_note: "Starting in 2 min" });
    query.mockResolvedValueOnce({ rows: [room] });
    await expect(MeetingsService.setWaitingNote(MEETING, HOST, "   ")).resolves.toEqual({ waiting_note: null });
  });

  it("rejects a lock request without a true or false", async () => {
    const res = createMockResponse();
    await (MeetingsController.setLocked as any)(
      createMockRequest({ user: { id: HOST, team_id: "t" }, params: { id: MEETING }, body: { locked: "yes" } } as any),
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
  });
});
