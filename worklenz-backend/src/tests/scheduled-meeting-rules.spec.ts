import {
  cleanScheduleInput,
  currentOccurrence,
  formatWhen,
  occurrencesBetween,
  ScheduleInputError,
  stepOccurrence,
  weekdayIn,
} from "../services/meetings/scheduled-meeting-rules";

const base = {
  title: "  Sprint   planning ",
  starts_at: "2026-12-21T13:00:00.000Z",
  duration_minutes: 60,
};

describe("scheduled meeting rules", () => {
  describe("cleanScheduleInput", () => {
    it("cleans a good schedule and fills the defaults", () => {
      const input = cleanScheduleInput({ ...base, invitee_user_ids: ["11111111-1111-4111-8111-111111111111", "nope", "11111111-1111-4111-8111-111111111111"] });
      expect(input).toMatchObject({
        title: "Sprint planning",
        durationMinutes: 60,
        repeat: null,
        reminderMinutes: 15,
        skipKnock: true,
        timeZone: "UTC",
        inviteeUserIds: ["11111111-1111-4111-8111-111111111111"],
        projectId: null,
      });
      expect(input.startsAt.toISOString()).toBe("2026-12-21T13:00:00.000Z");
    });

    it.each([
      [{ ...base, title: "" }, "INVALID_TITLE"],
      [{ ...base, starts_at: "soon" }, "INVALID_START"],
      [{ ...base, duration_minutes: 2 }, "INVALID_DURATION"],
      [{ ...base, repeat: "monthly" }, "INVALID_REPEAT"],
      [{ ...base, reminder_minutes: 7 }, "INVALID_REMINDER"],
    ])("refuses %j with %s", (body, code) => {
      expect(() => cleanScheduleInput(body as Record<string, unknown>)).toThrow(ScheduleInputError);
      try {
        cleanScheduleInput(body as Record<string, unknown>);
      } catch (error) {
        expect((error as ScheduleInputError).code).toBe(code);
      }
    });

    it("keeps a real time zone and drops a made-up one", () => {
      expect(cleanScheduleInput({ ...base, time_zone: "Africa/Cairo" }).timeZone).toBe("Africa/Cairo");
      expect(cleanScheduleInput({ ...base, time_zone: "Mars/Base" }).timeZone).toBe("UTC");
    });
  });

  describe("repeats", () => {
    // Fri 18 Dec 2026, 13:00 UTC
    const friday = new Date("2026-12-18T13:00:00.000Z");

    it("knows the weekday in a time zone", () => {
      expect(weekdayIn(friday, "UTC")).toBe(5);
      expect(weekdayIn(new Date("2026-12-18T23:30:00.000Z"), "Asia/Riyadh")).toBe(6);
    });

    it("steps daily, weekly and over the weekend for weekdays", () => {
      expect(stepOccurrence(friday, "daily", "UTC").toISOString()).toBe("2026-12-19T13:00:00.000Z");
      expect(stepOccurrence(friday, "weekly", "UTC").toISOString()).toBe("2026-12-25T13:00:00.000Z");
      expect(stepOccurrence(friday, "weekdays", "UTC").toISOString()).toBe("2026-12-21T13:00:00.000Z");
    });

    it("finds the time that hasn't ended yet", () => {
      const now = new Date("2026-12-22T15:00:00.000Z");
      expect(currentOccurrence(friday, 60, "daily", "UTC", now).toISOString()).toBe("2026-12-23T13:00:00.000Z");
      // Still on: 13:00–14:00 and it's 13:30.
      expect(currentOccurrence(friday, 60, "daily", "UTC", new Date("2026-12-22T13:30:00.000Z")).toISOString()).toBe("2026-12-22T13:00:00.000Z");
      expect(currentOccurrence(friday, 60, null, "UTC", now)).toBe(friday);
    });

    it("lists the times in a range for the calendar", () => {
      const times = occurrencesBetween(friday, "weekdays", "UTC", new Date("2026-12-18T00:00:00.000Z"), new Date("2026-12-24T23:59:59.000Z"));
      expect(times.map(d => d.toISOString().slice(0, 10))).toEqual(["2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
      expect(occurrencesBetween(friday, null, "UTC", new Date("2026-12-19T00:00:00Z"), new Date("2026-12-20T00:00:00Z"))).toEqual([]);
    });
  });

  it("writes the time in the meeting's time zone", () => {
    expect(formatWhen(new Date("2026-12-21T13:00:00.000Z"), "Africa/Cairo")).toBe("Mon 21 Dec, 15:00");
  });
});
