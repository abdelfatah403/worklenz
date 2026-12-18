jest.unmock("../controllers/scheduled-meetings-controller");
jest.unmock("../services/meetings/scheduled-meeting-rules");

jest.mock("../services/meetings/scheduled-meetings.service", () => ({
  __esModule: true,
  default: { respond: jest.fn(), list: jest.fn().mockResolvedValue([]) },
}));
jest.mock("../services/meetings/meetings.service", () => ({ __esModule: true, MeetingServiceError: class extends Error {} }));

import ScheduledMeetingsController from "../controllers/scheduled-meetings-controller";
import ScheduledMeetingsService from "../services/meetings/scheduled-meetings.service";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

const user = { id: "22222222-2222-4222-8222-222222222222", team_id: "44444444-4444-4444-8444-444444444444" };

describe("ScheduledMeetingsController", () => {
  // Loading the class runs its @HandleExceptions decorators, which crash the server if it's set up wrong.
  it("loads", () => {
    expect(typeof ScheduledMeetingsController.list).toBe("function");
  });

  it("refuses an answer other than going or not going", async () => {
    const res = createMockResponse();
    await (ScheduledMeetingsController.respond as any)(
      createMockRequest({ user, params: { id: "x" }, body: { response: "maybe" } } as any),
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(ScheduledMeetingsService.respond).not.toHaveBeenCalled();
  });

  it("lists the user's meetings", async () => {
    const res = createMockResponse();
    await (ScheduledMeetingsController.list as any)(createMockRequest({ user, query: {} } as any), res);
    expect(ScheduledMeetingsService.list).toHaveBeenCalledWith(user.team_id, user.id, undefined);
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
