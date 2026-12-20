import db from "../config/db";
import { sendEmail } from "../shared/email";
import { NotificationsService } from "../services/notifications/notifications.service";
import { processTodoReminders } from "../services/personal-todos/personal-todo-reminders.service";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn(), pool: { connect: jest.fn() } } }));
jest.mock("../shared/email", () => ({ sendEmail: jest.fn() }));
jest.mock("../services/notifications/notifications.service", () => ({ NotificationsService: { createNotification: jest.fn() } }));
jest.mock("../cron_jobs/helpers", () => ({ getBaseUrl: () => "https://app.example.test" }));

const query = db.query as jest.Mock;
const row = (over: Record<string, unknown>) => ({
  id: "t1",
  name: "Pay <the> bill",
  user_id: "u1",
  email: "someone@example.test",
  team_id: "team1",
  email_enabled: true,
  late: false,
  ...over,
});

describe("processTodoReminders", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (sendEmail as jest.Mock).mockResolvedValue("msg-1");
  });

  it("claims each due reminder once, notifies, emails when allowed and purges old deletes", async () => {
    query
      .mockResolvedValueOnce({ rows: [row({}), row({ id: "t2", email_enabled: false }), row({ id: "t3", late: true }), row({ id: "t4" })] })
      .mockResolvedValueOnce({ rowCount: 1 }) // t1 claimed
      .mockResolvedValueOnce({ rows: [] }) // t1: reminder emails not switched off
      .mockResolvedValueOnce({ rowCount: 1 }) // t2 claimed
      .mockResolvedValueOnce({ rowCount: 1 }) // t3 claimed (late: skipped)
      .mockResolvedValueOnce({ rowCount: 0 }) // t4 taken by another server
      .mockResolvedValueOnce({ rowCount: 0 }); // purge

    const result = await processTodoReminders(new Date("2026-12-17T12:00:00Z"));

    expect(result).toEqual({ sent: 2, skipped: 1, emails: 1 });
    expect(NotificationsService.createNotification).toHaveBeenCalledTimes(2);
    expect(NotificationsService.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        teamId: "team1",
        message: "Reminder: <b>Pay &lt;the&gt; bill</b>",
        messageKey: "notifications.todoReminder",
        messageParams: { todo: "Pay <the> bill" },
        url: "/worklenz/home/todo",
        taskId: null,
        projectId: null,
      })
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[6][0]).toContain("DELETE FROM personal_todo_list");
  });
});
