import jwt from "jsonwebtoken";
import LiveKitService from "./livekit.service";
import MeetingsService, { MeetingServiceError } from "./meetings.service";
import db from "../../config/db";

describe("LiveKitService & MeetingsService", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it("reports unconfigured when LIVEKIT env vars are empty or placeholders", () => {
    process.env.LIVEKIT_URL = "";
    process.env.LIVEKIT_API_KEY = "";
    process.env.LIVEKIT_API_SECRET = "";
    expect(LiveKitService.isConfigured()).toBe(false);
  });

  it("normalizes wss/https URLs and generates valid JWT tokens with roomAdmin matching creator role", async () => {
    process.env.LIVEKIT_URL = "wss://demo.livekit.cloud";
    process.env.LIVEKIT_API_KEY = "APIkeyDemo12345";
    process.env.LIVEKIT_API_SECRET = "SecretDemoKey123456789012345678901234";

    expect(LiveKitService.isConfigured()).toBe(true);
    expect(LiveKitService.getWsUrl()).toBe("wss://demo.livekit.cloud");
    expect(LiveKitService.getHttpUrl()).toBe("https://demo.livekit.cloud");

    const adminJwt = await LiveKitService.generateRoomToken({
      roomName: "wl-room-1",
      userId: "user-admin",
      userName: "Admin User",
      isAdmin: true,
      ttlSeconds: 3600,
    });
    const decodedAdmin = jwt.decode(adminJwt) as { video?: { roomAdmin?: boolean; room?: string } };
    expect(decodedAdmin?.video?.room).toBe("wl-room-1");
    expect(decodedAdmin?.video?.roomAdmin).toBe(true);

    const guestJwt = await LiveKitService.generateRoomToken({
      roomName: "wl-room-1",
      userId: "user-member",
      userName: "Member User",
      isAdmin: false,
      ttlSeconds: 3600,
    });
    const decodedGuest = jwt.decode(guestJwt) as { video?: { roomAdmin?: boolean } };
    expect(decodedGuest?.video?.roomAdmin).toBe(false);
  });

  it("rejects non-admin attempts to approve join requests", async () => {
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          team_id: "22222222-2222-4222-8222-222222222222",
          admin_user_id: "33333333-3333-4333-8333-333333333333",
          title: "Architecture Sync",
          livekit_room_name: "wl-room-test",
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        },
      ],
    } as never);

    await expect(
      MeetingsService.respondToJoinRequest({
        meetingId: "11111111-1111-4111-8111-111111111111",
        requestId: "44444444-4444-4444-8444-444444444444",
        teamId: "22222222-2222-4222-8222-222222222222",
        adminUserId: "99999999-9999-4999-8999-999999999999",
        action: "approve",
      })
    ).rejects.toMatchObject<Partial<MeetingServiceError>>({
      statusCode: 403,
      code: "FORBIDDEN",
    });
  });

  it("blocks unapproved participants from obtaining a LiveKit room token", async () => {
    const querySpy = jest.spyOn(db, "query");
    querySpy
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            team_id: "22222222-2222-4222-8222-222222222222",
            admin_user_id: "33333333-3333-4333-8333-333333333333",
            title: "Sprint Demo",
            livekit_room_name: "wl-room-demo",
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ status: "pending" }],
      } as never);

    await expect(
      MeetingsService.getMeetingToken(
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        { id: "55555555-5555-4555-8555-555555555555", name: "Pending User" }
      )
    ).rejects.toMatchObject<Partial<MeetingServiceError>>({
      statusCode: 403,
      code: "APPROVAL_PENDING",
    });
  });
});
