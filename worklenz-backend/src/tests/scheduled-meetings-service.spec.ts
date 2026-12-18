jest.unmock("../services/meetings/scheduled-meetings.service");
jest.unmock("../services/meetings/scheduled-meeting-rules");

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn(), pool: { connect: jest.fn() } } }));
jest.mock("../shared/email", () => ({ sendEmail: jest.fn() }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../cron_jobs/helpers", () => ({ getBaseUrl: () => "https://app.example.test" }));
jest.mock("../services/notifications/notifications.service", () => ({ NotificationsService: { createNotification: jest.fn() } }));
jest.mock("../services/meetings/meetings.service", () => ({
  __esModule: true,
  default: { createMeeting: jest.fn(), getMeetingDetail: jest.fn() },
  MeetingServiceError: class MeetingServiceError extends Error {
    statusCode: number;
    code: string;
    constructor(statusCode: number, code: string, message: string) {
      super(message);
      this.statusCode = statusCode;
      this.code = code;
    }
  },
}));

import db from "../config/db";
import ScheduledMeetingsService from "../services/meetings/scheduled-meetings.service";
import { NotificationsService } from "../services/notifications/notifications.service";

const query = db.query as jest.Mock;
const ID = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

describe("ScheduledMeetingsService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    query.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("refuses an answer from someone who isn't invited", async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(ScheduledMeetingsService.respond(ID, USER, "going")).rejects.toMatchObject({ statusCode: 404, code: "NOT_INVITED" });
  });

  it("skips a reminder that is more than 10 minutes late and sends nothing", async () => {
    query
      .mockResolvedValueOnce({ rows: [] }) // no repeating meetings to move on
      .mockResolvedValueOnce({ rows: [{ id: ID, host_user_id: USER, in_time: false }] }); // claimed, but late
    const result = await ScheduledMeetingsService.runDueWork(new Date("2026-12-21T13:30:00Z"));
    expect(result).toEqual({ reminded: 0, advanced: 0 });
    expect(NotificationsService.createNotification).not.toHaveBeenCalled();
  });

  it("moves an ended repeating meeting on to its next time", async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ id: ID, starts_at: "2026-12-14T13:00:00.000Z", duration_minutes: 60, repeat: "weekly", time_zone: "UTC" }],
      })
      .mockResolvedValueOnce({ rowCount: 1 }) // update starts_at
      .mockResolvedValueOnce({ rowCount: 0 }) // reset not-going answers
      .mockResolvedValueOnce({ rows: [] }); // no reminders due
    const result = await ScheduledMeetingsService.runDueWork(new Date("2026-12-17T10:00:00Z"));
    expect(result.advanced).toBe(1);
    expect(query.mock.calls[1][1]).toEqual([ID, "2026-12-21T13:00:00.000Z"]);
  });
});
