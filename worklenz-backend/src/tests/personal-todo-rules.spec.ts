import { cleanTodoPatch, isDateOnly, nextRepeatDate, shiftReminder } from "../services/personal-todos/personal-todo-rules";
import { buildReminderEmail, escapeHtml } from "../services/personal-todos/personal-todo-reminders.service";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn(), pool: { connect: jest.fn() } } }));
jest.mock("../shared/email", () => ({ sendEmail: jest.fn() }));
jest.mock("../services/notifications/notifications.service", () => ({ NotificationsService: { createNotification: jest.fn() } }));

describe("personal to-do rules", () => {
  describe("nextRepeatDate", () => {
    // Thursday 17 Dec 2026
    const today = "2026-12-17";

    it.each([
      ["daily", "2026-12-17", "2026-12-18"],
      ["weekly", "2026-12-17", "2026-12-24"],
      ["monthly", "2026-12-17", "2027-01-17"],
      ["yearly", "2026-12-17", "2027-12-17"],
      ["weekdays", "2026-12-18", "2026-12-21"],
    ] as const)("%s from %s is %s", (repeat, from, expected) => {
      expect(nextRepeatDate(repeat, from, today)).toBe(expected);
    });

    it("keeps month ends inside the month", () => {
      expect(nextRepeatDate("monthly", "2027-01-31", "2027-01-31")).toBe("2027-02-28");
    });

    it("rolls an old day forward past today instead of bringing back overdue copies", () => {
      expect(nextRepeatDate("daily", "2026-12-01", today)).toBe("2026-12-18");
      expect(nextRepeatDate("weekly", "2026-12-03", today)).toBe("2026-12-24");
    });

    it("starts from today when the to-do had no day", () => {
      expect(nextRepeatDate("daily", null, today)).toBe("2026-12-18");
    });
  });

  it("moves a reminder with its day and keeps the time", () => {
    expect(shiftReminder("2026-12-17T09:30:00.000Z", "2026-12-17", "2026-12-24")).toBe("2026-12-24T09:30:00.000Z");
    expect(shiftReminder(null, "2026-12-17", "2026-12-24")).toBeNull();
  });

  it("checks real calendar days", () => {
    expect(isDateOnly("2026-02-28")).toBe(true);
    expect(isDateOnly("2026-02-30")).toBe(false);
    expect(isDateOnly("2026-2-3")).toBe(false);
  });

  describe("cleanTodoPatch", () => {
    it("keeps only known fields in a safe shape", () => {
      const patch = cleanTodoPatch({
        name: "  Pay   the bill  ",
        due_date: "2026-12-18",
        repeat: "hourly",
        important: 1,
        list_id: "not-a-uuid",
        user_id: "someone-else",
        done: true,
        sort_order: Infinity,
      } as unknown as Record<string, unknown>);
      expect(patch).toEqual({ name: "Pay the bill", due_date: "2026-12-18", important: true, done: true });
      expect((patch as Record<string, unknown>).user_id).toBeUndefined();
    });

    it("allows clearing fields with null", () => {
      expect(cleanTodoPatch({ due_date: null, remind_at: "", repeat: null, notes: null, task_id: null })).toEqual({
        due_date: null,
        remind_at: null,
        repeat: null,
        notes: null,
        task_id: null,
      });
    });

    it("drops an empty name and limits the length", () => {
      expect(cleanTodoPatch({ name: "   " }).name).toBeUndefined();
      expect(cleanTodoPatch({ name: "x".repeat(300) }).name).toHaveLength(100);
    });

    it("cleans steps", () => {
      const patch = cleanTodoPatch({ steps: [{ id: "a", name: " One ", done: 1 }, { name: "" }, "junk", { name: "Two" }] });
      expect(patch.steps).toEqual([
        { id: "a", name: "One", done: true },
        { id: "s2", name: "Two", done: false },
      ]);
    });

    it("normalises reminder times to ISO", () => {
      expect(cleanTodoPatch({ remind_at: "2026-12-18T09:00:00+02:00" }).remind_at).toBe("2026-12-18T07:00:00.000Z");
      expect(cleanTodoPatch({ remind_at: "soon" }).remind_at).toBeUndefined();
    });
  });

  it("escapes to-do names in reminder emails", () => {
    expect(escapeHtml(`<img src=x onerror="1">&'`)).toBe("&lt;img src=x onerror=&quot;1&quot;&gt;&amp;&#39;");
    const { subject, html } = buildReminderEmail("<b>Pay</b>", "https://example.test/worklenz/home/todo");
    expect(subject).toBe("Reminder: <b>Pay</b>");
    expect(html).toContain("&lt;b&gt;Pay&lt;/b&gt;");
    expect(html).not.toContain("<b><b>");
  });
});
