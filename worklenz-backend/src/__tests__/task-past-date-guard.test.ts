/**
 * Past-date prevention for task dates: the pure rule (timezones, tolerance, "only when changed") and the
 * database-backed check the socket handlers and HTTP endpoints call.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));

jest.mock("../shared/i18n-helper", () => ({
  I18nHelper: {
    getUserLanguage: jest.fn().mockResolvedValue("en"),
    getFixedT: jest.fn(() => (_key: string, options: { defaultValue: string }) => options.defaultValue),
  },
}));

import db from "../config/db";
import {
  checkTaskDatesNotInPast,
  findPastTaskDateChange,
  isTaskDateChanged,
  isTaskDateInPast,
  minimumAllowedTaskDay,
  TASK_DATE_IN_PAST_CODE,
  taskDateCalendarDay,
} from "../shared/task-past-date-guard";

const query = db.query as jest.Mock;

/** 2026-12-13 10:00 UTC: 12:00 in Cairo, 05:00 in New York, 23:00 in Auckland. */
const NOON_UTC = new Date("2026-12-13T10:00:00Z");
/** 2026-12-13 02:00 UTC: still 2026-12-12 21:00 in New York, already 2026-12-13 04:00 in Cairo. */
const EARLY_UTC = new Date("2026-12-13T02:00:00Z");
/** 2026-12-12 23:00 UTC: already 2026-12-13 01:00 in Cairo and 2026-12-13 12:00 in Auckland. */
const LATE_UTC = new Date("2026-12-12T23:00:00Z");

describe("isTaskDateInPast", () => {
  it("accepts today and the future in every timezone", () => {
    for (const zone of ["UTC", "Africa/Cairo", "America/New_York", "Pacific/Auckland", "Pacific/Kiritimati", "Etc/GMT+12"]) {
      for (const now of [NOON_UTC, EARLY_UTC, LATE_UTC]) {
        const today = minimumAllowedTaskDay({ timeZones: [zone], now });
        expect(isTaskDateInPast(today, { timeZones: [zone], now })).toBe(false);
        expect(isTaskDateInPast("2027-01-01", { timeZones: [zone], now })).toBe(false);
      }
    }
  });

  it("rejects yesterday in every timezone", () => {
    for (const zone of ["UTC", "Africa/Cairo", "America/New_York", "Pacific/Auckland", "Pacific/Kiritimati", "Etc/GMT+12"]) {
      for (const now of [NOON_UTC, EARLY_UTC, LATE_UTC]) {
        const today = minimumAllowedTaskDay({ timeZones: [zone], now });
        const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
        expect(isTaskDateInPast(yesterday, { timeZones: [zone], now })).toBe(true);
      }
    }
  });

  it("uses the earliest 'today' when the person is west of the team", () => {
    // Team in Cairo (already the 13th), person in New York (still the 12th): the 12th is their today.
    const options = { timeZones: ["Africa/Cairo", "America/New_York"], now: EARLY_UTC };
    expect(minimumAllowedTaskDay(options)).toBe("2026-12-12");
    expect(isTaskDateInPast("2026-12-12", options)).toBe(false);
    expect(isTaskDateInPast("2026-12-11", options)).toBe(true);
  });

  it("uses the earliest 'today' when the person is east of the team", () => {
    // Team in New York (still the 12th), person in Cairo (the 13th): the team's today stays allowed.
    const options = { timeZones: ["America/New_York", "Africa/Cairo"], now: EARLY_UTC };
    expect(isTaskDateInPast("2026-12-13", options)).toBe(false);
    expect(isTaskDateInPast("2026-12-12", options)).toBe(false);
    expect(isTaskDateInPast("2026-12-11", options)).toBe(true);
  });

  it("accepts a local-midnight timestamp for today (UTC 'yesterday' east of Greenwich)", () => {
    // Cairo's 2026-12-13 00:00 is 2026-12-12 22:00 UTC.
    expect(isTaskDateInPast("2026-12-12T22:00:00.000Z", { timeZones: ["Africa/Cairo"], now: NOON_UTC })).toBe(false);
    expect(isTaskDateInPast("2026-12-13T00:00:00+02:00", { timeZones: ["Africa/Cairo"], now: NOON_UTC })).toBe(false);
    // Even when the person's timezone is unknown (only UTC is), today's local midnight is tolerated.
    expect(isTaskDateInPast("2026-12-12T22:00:00.000Z", { timeZones: [], now: NOON_UTC })).toBe(false);
    // Cairo's yesterday midnight is still rejected.
    expect(isTaskDateInPast("2026-12-11T22:00:00.000Z", { timeZones: ["Africa/Cairo"], now: NOON_UTC })).toBe(true);
    expect(isTaskDateInPast("2026-12-11T22:00:00.000Z", { timeZones: [], now: NOON_UTC })).toBe(true);
  });

  it("accepts Date objects and ignores empty or unparseable values", () => {
    expect(isTaskDateInPast(new Date("2026-12-13T00:00:00Z"), { timeZones: ["UTC"], now: NOON_UTC })).toBe(false);
    expect(isTaskDateInPast(new Date("2026-12-01T00:00:00Z"), { timeZones: ["UTC"], now: NOON_UTC })).toBe(true);
    expect(isTaskDateInPast(null, { timeZones: ["UTC"], now: NOON_UTC })).toBe(false);
    expect(isTaskDateInPast("", { timeZones: ["UTC"], now: NOON_UTC })).toBe(false);
    expect(isTaskDateInPast("not a date", { timeZones: ["UTC"], now: NOON_UTC })).toBe(false);
  });

  it("ignores unknown timezone names", () => {
    expect(minimumAllowedTaskDay({ timeZones: ["Mars/Olympus", null, undefined], now: NOON_UTC })).toBe("2026-12-13");
  });
});

describe("isTaskDateChanged / findPastTaskDateChange", () => {
  const options = { timeZones: ["UTC"], now: NOON_UTC };

  it("treats the same calendar day as unchanged, whatever the format", () => {
    expect(isTaskDateChanged("2026-12-01", new Date("2026-12-01T00:00:00Z"))).toBe(false);
    expect(isTaskDateChanged("2026-12-01T00:00:00.000Z", "2026-12-01")).toBe(false);
    expect(isTaskDateChanged("2026-12-02", new Date("2026-12-01T00:00:00Z"))).toBe(true);
    expect(isTaskDateChanged(null, null)).toBe(false);
    expect(isTaskDateChanged(null, "2026-12-01")).toBe(true);
    expect(taskDateCalendarDay(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12-01");
  });

  it("lets an existing past date stay on an update that does not move it", () => {
    expect(findPastTaskDateChange([
      { field: "start_date", next: "2026-12-01", current: new Date("2026-12-01T00:00:00Z") },
      { field: "end_date", next: "2026-12-05T00:00:00.000Z", current: new Date("2026-12-05T00:00:00Z") },
    ], options)).toBeNull();
  });

  it("rejects moving a date to another past day and allows clearing it", () => {
    expect(findPastTaskDateChange([
      { field: "end_date", next: "2026-12-06", current: new Date("2026-12-05T00:00:00Z") },
    ], options)?.field).toBe("end_date");
    expect(findPastTaskDateChange([{ field: "end_date", next: null, current: new Date("2026-12-05T00:00:00Z") }], options)).toBeNull();
    expect(findPastTaskDateChange([{ field: "end_date", next: "", current: new Date("2026-12-05T00:00:00Z") }], options)).toBeNull();
  });

  it("rejects a past date on a new task and accepts today", () => {
    expect(findPastTaskDateChange([{ field: "start_date", next: "2026-12-12" }], options)?.field).toBe("start_date");
    expect(findPastTaskDateChange([{ field: "start_date", next: "2026-12-13" }], options)).toBeNull();
  });
});

describe("checkTaskDatesNotInPast", () => {
  const realNow = Date.now;

  const mockDatabase = (tasks: Array<{ id: string; start_date: Date | null; end_date: Date | null; team_time_zone: string }>, userZone = "UTC") => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM tasks t")) return { rows: tasks };
      if (sql.includes("FROM users u")) return { rows: [{ name: userZone }] };
      if (sql.includes("task_deadline_timezone($1")) return { rows: [{ team_time_zone: "UTC" }] };
      return { rows: [] };
    });
  };

  beforeEach(() => {
    query.mockReset();
    Date.now = () => NOON_UTC.getTime();
  });

  afterAll(() => {
    Date.now = realNow;
  });

  const pastTask = { id: "t1", start_date: new Date("2026-12-01T00:00:00Z"), end_date: new Date("2026-12-05T00:00:00Z"), team_time_zone: "UTC" };

  it("does not query anything when no date is being written", async () => {
    expect(await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1"], dates: {} })).toBeNull();
    expect(await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1"], dates: { end_date: null, start_date: "" } })).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("allows today and rejects yesterday with the translated message", async () => {
    mockDatabase([{ ...pastTask, start_date: null, end_date: null }]);
    expect(await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1"], dates: { end_date: "2026-12-13" }, now: NOON_UTC })).toBeNull();

    const violation = await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1"], dates: { end_date: "2026-12-12" }, now: NOON_UTC });
    expect(violation).toEqual({ code: TASK_DATE_IN_PAST_CODE, field: "end_date", message: "You can't set a date in the past" });
  });

  it("keeps a task with past dates editable when the form re-sends its unchanged dates", async () => {
    mockDatabase([pastTask]);
    expect(await checkTaskDatesNotInPast({
      userId: "u1",
      taskIds: ["t1"],
      dates: { start_date: "2026-12-01T00:00:00.000Z", end_date: "2026-12-05T00:00:00.000Z" },
      now: NOON_UTC,
    })).toBeNull();
  });

  it("rejects a bulk change when any selected task would move to a past day", async () => {
    mockDatabase([
      { ...pastTask, id: "t1", end_date: new Date("2026-12-10T00:00:00Z") },
      { ...pastTask, id: "t2", end_date: new Date("2026-12-20T00:00:00Z") },
    ]);
    // t1 already has that deadline, t2 would be moved back to it.
    expect((await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1", "t2"], dates: { end_date: "2026-12-10" }, now: NOON_UTC }))?.field)
      .toBe("end_date");
  });

  it("uses the acting user's and the browser's timezone so their today is never rejected", async () => {
    // Team in Auckland is already on the 14th; the user (New York) is on the 13th.
    mockDatabase([{ ...pastTask, start_date: null, end_date: null, team_time_zone: "Pacific/Auckland" }], "America/New_York");
    const now = new Date("2026-12-13T20:00:00Z");
    expect(await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1"], dates: { start_date: "2026-12-13" }, now })).toBeNull();
    expect(await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1"], dates: { start_date: "2026-12-12" }, now })).not.toBeNull();

    mockDatabase([{ ...pastTask, start_date: null, end_date: null, team_time_zone: "Pacific/Auckland" }], "Pacific/Auckland");
    expect(await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["t1"], dates: { start_date: "2026-12-13" }, now })).not.toBeNull();
    expect(await checkTaskDatesNotInPast({
      userId: "u1", clientTimeZone: "America/New_York", taskIds: ["t1"], dates: { start_date: "2026-12-13" }, now,
    })).toBeNull();
  });

  it("checks the dates of a task that is being created", async () => {
    mockDatabase([]);
    expect(await checkTaskDatesNotInPast({ userId: "u1", projectId: "p1", dates: { end_date: "2026-12-13" }, now: NOON_UTC })).toBeNull();
    expect((await checkTaskDatesNotInPast({ userId: "u1", projectId: "p1", dates: { start_date: "2026-12-01" }, now: NOON_UTC }))?.field)
      .toBe("start_date");
  });

  it("allows the write when the task ids match nothing (the update will not touch a row)", async () => {
    mockDatabase([]);
    expect(await checkTaskDatesNotInPast({ userId: "u1", taskIds: ["missing"], dates: { end_date: "2020-01-01" }, now: NOON_UTC })).toBeNull();
  });
});
