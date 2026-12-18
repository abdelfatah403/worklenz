/**
 * Pure rules for scheduled meetings: what a client may send, and when a repeating meeting happens.
 * No database here, so the service and its tests share one copy.
 */

export const SCHEDULE_REPEATS = ["daily", "weekdays", "weekly"] as const;
export type ScheduleRepeat = typeof SCHEDULE_REPEATS[number];
export const REMINDER_CHOICES = [0, 5, 15, 60, 1440] as const;
export const SCHEDULE_DURATIONS = { min: 5, max: 720 } as const;

export interface IScheduleInput {
  title: string;
  description: string | null;
  startsAt: Date;
  durationMinutes: number;
  repeat: ScheduleRepeat | null;
  timeZone: string;
  reminderMinutes: number;
  skipKnock: boolean;
  inviteeUserIds: string[];
  projectId: string | null;
  taskId: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

export const isTimeZone = (tz: unknown): tz is string => {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export class ScheduleInputError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

/** Checks and cleans a schedule from the client; throws ScheduleInputError with a code. */
export function cleanScheduleInput(body: Record<string, unknown> | null | undefined): IScheduleInput {
  const b = body ?? {};
  const title = typeof b.title === "string" ? b.title.replace(/\s+/g, " ").trim() : "";
  if (!title || title.length > 120) throw new ScheduleInputError("INVALID_TITLE", "A name of 1 to 120 characters is required");

  const description = typeof b.description === "string" && b.description.trim() ? b.description.trim().slice(0, 1000) : null;

  const startsAt = typeof b.starts_at === "string" ? new Date(b.starts_at) : null;
  if (!startsAt || Number.isNaN(startsAt.getTime())) throw new ScheduleInputError("INVALID_START", "A valid start time is required");

  const durationMinutes = Math.round(Number(b.duration_minutes));
  if (!Number.isFinite(durationMinutes) || durationMinutes < SCHEDULE_DURATIONS.min || durationMinutes > SCHEDULE_DURATIONS.max) {
    throw new ScheduleInputError("INVALID_DURATION", "Length must be between 5 minutes and 12 hours");
  }

  const repeat = b.repeat === null || b.repeat === undefined || b.repeat === "" ? null : b.repeat;
  if (repeat !== null && !SCHEDULE_REPEATS.includes(repeat as ScheduleRepeat)) {
    throw new ScheduleInputError("INVALID_REPEAT", "Unknown repeat");
  }

  const reminderMinutes = b.reminder_minutes === undefined ? 15 : Number(b.reminder_minutes);
  if (!(REMINDER_CHOICES as readonly number[]).includes(reminderMinutes)) {
    throw new ScheduleInputError("INVALID_REMINDER", "Unknown reminder");
  }

  const inviteeUserIds = Array.isArray(b.invitee_user_ids)
    ? [...new Set((b.invitee_user_ids as unknown[]).filter(isUuid))].slice(0, 200)
    : [];

  return {
    title,
    description,
    startsAt,
    durationMinutes,
    repeat: repeat as ScheduleRepeat | null,
    timeZone: isTimeZone(b.time_zone) ? b.time_zone : "UTC",
    reminderMinutes,
    skipKnock: b.skip_knock === undefined ? true : !!b.skip_knock,
    inviteeUserIds,
    projectId: isUuid(b.project_id) ? b.project_id : null,
    taskId: isUuid(b.task_id) ? b.task_id : null,
  };
}

const DAY_MS = 86400000;

/** Day of the week (0 = Sunday) of a moment in a time zone. */
export function weekdayIn(date: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone }).format(date);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}

/** The next time after `from` for a repeating meeting (same clock time; weekdays skips Sat and Sun). */
export function stepOccurrence(from: Date, repeat: ScheduleRepeat, timeZone: string): Date {
  if (repeat === "weekly") return new Date(from.getTime() + 7 * DAY_MS);
  let next = new Date(from.getTime() + DAY_MS);
  if (repeat === "weekdays") {
    for (let i = 0; i < 3; i++) {
      const day = weekdayIn(next, timeZone);
      if (day !== 0 && day !== 6) break;
      next = new Date(next.getTime() + DAY_MS);
    }
  }
  return next;
}

/**
 * The first time of a repeating meeting that hasn't ended yet at `now`. A one-off meeting just
 * returns its own start.
 */
export function currentOccurrence(startsAt: Date, durationMinutes: number, repeat: ScheduleRepeat | null, timeZone: string, now: Date): Date {
  if (!repeat) return startsAt;
  let at = startsAt;
  for (let i = 0; i < 2000 && at.getTime() + durationMinutes * 60000 <= now.getTime(); i++) {
    at = stepOccurrence(at, repeat, timeZone);
  }
  return at;
}

/** Every time a meeting happens between `from` and `to` (for the calendar), at most `max`. */
export function occurrencesBetween(
  startsAt: Date,
  repeat: ScheduleRepeat | null,
  timeZone: string,
  from: Date,
  to: Date,
  max = 100
): Date[] {
  if (!repeat) return startsAt >= from && startsAt <= to ? [startsAt] : [];
  const out: Date[] = [];
  let at = startsAt;
  for (let i = 0; i < 5000 && at <= to && out.length < max; i++) {
    if (at >= from) out.push(at);
    at = stepOccurrence(at, repeat, timeZone);
  }
  return out;
}

/** "Mon, Dec 21, 15:00" in the meeting's time zone, for notifications and emails. */
export function formatWhen(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(date);
}
