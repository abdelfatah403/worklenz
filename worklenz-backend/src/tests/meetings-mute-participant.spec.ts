jest.unmock("../controllers/meetings-controller");
jest.unmock("../shared/validation-helpers");

jest.mock("../services/meetings/meetings.service", () => ({
  __esModule: true,
  default: { muteParticipant: jest.fn() },
  MeetingServiceError: class MeetingServiceError extends Error {},
}));

import MeetingsController from "../controllers/meetings-controller";
import MeetingsService from "../services/meetings/meetings.service";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

const MEETING = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
const user = { id: "33333333-3333-4333-8333-333333333333", team_id: "44444444-4444-4444-8444-444444444444" };

const call = async (body: object, params: object = { id: MEETING, userId: TARGET }) => {
  const res = createMockResponse();
  await (MeetingsController.muteParticipant as any)(createMockRequest({ user, params, body } as any), res);
  return res;
};

describe("MeetingsController.muteParticipant", () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(["microphone", "camera", "screen"])("mutes the %s of one person through the service", async source => {
    (MeetingsService.muteParticipant as jest.Mock).mockResolvedValue({ mutedCount: 1 });
    const res = await call({ source });
    expect(MeetingsService.muteParticipant).toHaveBeenCalledWith({
      meetingId: MEETING,
      adminUserId: user.id,
      targetUserId: TARGET,
      source,
    });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("refuses an unknown source without calling the service", async () => {
    const res = await call({ source: "everything" });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(MeetingsService.muteParticipant).not.toHaveBeenCalled();
  });

  it("refuses ids that are not UUIDs", async () => {
    const res = await call({ source: "microphone" }, { id: MEETING, userId: "nope" });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(MeetingsService.muteParticipant).not.toHaveBeenCalled();
  });
});
