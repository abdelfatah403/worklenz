import momentTime from "moment-timezone";

import db from "../config/db";
import { I18nHelper } from "./i18n-helper";

/**
 * Past-date prevention for task dates (start date and deadline).
 *
 * Rule: a person may not set a task's start date or deadline to a day before today. The rule is only
 * applied when the date is being changed to a NEW value by a person (socket handlers and the HTTP / bulk
 * endpoints): a task that already carries a past date keeps it on unrelated updates, clearing a date is
 * always allowed, and system / integration writers (template apply, imports, TeamLogger sync, recurring
 * tasks, duplication, the automatic start-date trigger) never go through this guard.
 *
 * "Today" is evaluated in the team's timezone (task_deadline_timezone(), the same helper the deadline
 * job and the automatic start date use), in the acting user's own timezone and, when the client sent it,
 * in the browser's timezone. The EARLIEST of those "todays" is the minimum allowed day, so a day that is
 * still "today" for the person picking it is never rejected because the team lives further east.
 *
 * A task date is the UTC calendar day of the stored value (the convention every date picker and API
 * response uses). Clients that send a full timestamp for their local midnight get a tolerance: the value
 * is also read in each known timezone, and a timestamp may fall up to 14 hours (the largest UTC offset)
 * before UTC midnight of the minimum day. A plain YYYY-MM-DD value is always compared strictly.
 */

export const TASK_DATE_IN_PAST_CODE = "TASK_DATE_IN_PAST";
export const TASK_DATE_IN_PAST_DEFAULT_MESSAGE = "You can't set a date in the past";

export type TaskDateValue = string | number | Date | { toDate(): Date } | null | undefined;
export type TaskDateField = "start_date" | "end_date";

export interface IPastDateOptions {
  /** Timezone names in which "today" is evaluated. Unknown / empty names are ignored (UTC is the fallback). */
  timeZones: Array<string | null | undefined>;
  /** Injectable clock for tests. */
  now?: Date;
}

export interface ITaskDateChange {
  field: TaskDateField;
  /** The value being written. */
  next: TaskDateValue;
  /** The value currently stored (undefined / null for a new task). */
  current?: TaskDateValue;
}

export interface ITaskDateViolation {
  code: typeof TASK_DATE_IN_PAST_CODE;
  field: TaskDateField;
  message: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HAS_ZONE = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
const MAX_UTC_OFFSET_MS = 14 * 60 * 60 * 1000;

interface IParsedTaskDate {
  /** The instant the database would store. */
  instant: number;
  /** TRUE when the value carried no time of day (YYYY-MM-DD). */
  dateOnly: boolean;
}

function isEmpty(value: TaskDateValue): value is null | undefined | "" {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

function parseTaskDate(value: TaskDateValue): IParsedTaskDate | null {
  if (isEmpty(value)) return null;

  if (typeof value === "string") {
    const text = value.trim();
    if (DATE_ONLY.test(text)) {
      const parsed = momentTime.utc(text, "YYYY-MM-DD", true);
      return parsed.isValid() ? { instant: parsed.valueOf(), dateOnly: true } : null;
    }
    // A timestamp without an offset is read as UTC, like the database session does.
    const parsed = HAS_ZONE.test(text) ? momentTime.parseZone(text, momentTime.ISO_8601) : momentTime.utc(text, momentTime.ISO_8601);
    return parsed.isValid() ? { instant: parsed.valueOf(), dateOnly: false } : null;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? { instant: value, dateOnly: false } : null;
  }

  const asDate = value instanceof Date ? value : value.toDate();
  const instant = asDate.getTime();
  return Number.isNaN(instant) ? null : { instant, dateOnly: false };
}

function validTimeZones(timeZones: Array<string | null | undefined>): string[] {
  const names = new Set<string>();
  for (const name of timeZones) {
    if (name && momentTime.tz.zone(name)) names.add(name);
  }
  if (!names.size) names.add("UTC");
  return [...names];
}

/** The UTC calendar day (YYYY-MM-DD) of a task date value, or null when it is empty / unparseable. */
export function taskDateCalendarDay(value: TaskDateValue): string | null {
  const parsed = parseTaskDate(value);
  return parsed ? momentTime.utc(parsed.instant).format("YYYY-MM-DD") : null;
}

/** Today's date (YYYY-MM-DD) in the earliest of the given timezones: the minimum day a task date may be set to. */
export function minimumAllowedTaskDay(options: IPastDateOptions): string {
  const now = options.now ?? new Date();
  return validTimeZones(options.timeZones)
    .map(zone => momentTime.tz(now, zone).format("YYYY-MM-DD"))
    .sort()[0];
}

/** TRUE when the value is a day before today. Empty and unparseable values are never "in the past". */
export function isTaskDateInPast(value: TaskDateValue, options: IPastDateOptions): boolean {
  const parsed = parseTaskDate(value);
  if (!parsed) return false;

  const now = options.now ?? new Date();
  const zones = validTimeZones(options.timeZones);
  const minimumDay = minimumAllowedTaskDay({ timeZones: zones, now });

  if (momentTime.utc(parsed.instant).format("YYYY-MM-DD") >= minimumDay) return false;
  if (parsed.dateOnly) return true;

  // A full timestamp: the client may have sent its local midnight, which is "yesterday" in UTC for every
  // timezone east of Greenwich.
  for (const zone of zones) {
    if (momentTime.tz(parsed.instant, zone).format("YYYY-MM-DD") >= momentTime.tz(now, zone).format("YYYY-MM-DD")) {
      return false;
    }
  }

  const minimumInstant = momentTime.utc(minimumDay, "YYYY-MM-DD", true).valueOf();
  return parsed.instant < minimumInstant - MAX_UTC_OFFSET_MS;
}

/** TRUE when `next` is a different calendar day than `current` (clearing counts as a change, but never as a past date). */
export function isTaskDateChanged(next: TaskDateValue, current: TaskDateValue): boolean {
  const nextParsed = parseTaskDate(next);
  const currentParsed = parseTaskDate(current);
  if (!nextParsed || !currentParsed) return !!nextParsed !== !!currentParsed;
  if (nextParsed.instant === currentParsed.instant) return false;
  return taskDateCalendarDay(next) !== taskDateCalendarDay(current);
}

/** The first change that sets a NEW date in the past, or null when every change is allowed. */
export function findPastTaskDateChange(changes: ITaskDateChange[], options: IPastDateOptions): ITaskDateChange | null {
  for (const change of changes) {
    if (isEmpty(change.next)) continue; // clearing a date is always allowed
    if (!isTaskDateChanged(change.next, change.current)) continue; // an existing past date may stay
    if (isTaskDateInPast(change.next, options)) return change;
  }
  return null;
}

export interface ITaskDateGuardRequest {
  /** The person making the change. */
  userId?: string | null;
  /** Timezone reported by the client (socket payload `time_zone`, optional). */
  clientTimeZone?: string | null;
  /** Existing task(s) being updated: their stored dates decide whether a value is "new". */
  taskIds?: string[];
  /** Project of a task that is being created (no stored dates yet). */
  projectId?: string | null;
  /** Dates being written. A key that is absent (undefined) is not being written and is ignored. */
  dates: Partial<Record<TaskDateField, TaskDateValue>>;
  now?: Date;
}

interface IGuardTaskRow {
  id: string;
  start_date: Date | null;
  end_date: Date | null;
  team_time_zone: string | null;
}

/**
 * Database-backed check used by the socket handlers and HTTP endpoints. Returns null when the write is
 * allowed, or the violation (with the message translated to the acting user's language) when it would set
 * a new date in the past.
 */
export async function checkTaskDatesNotInPast(request: ITaskDateGuardRequest): Promise<ITaskDateViolation | null> {
  const fields = (["start_date", "end_date"] as TaskDateField[])
    .filter(field => request.dates[field] !== undefined && !isEmpty(request.dates[field]));
  if (!fields.length) return null;

  const taskIds = (request.taskIds || []).filter(Boolean);
  let tasks: IGuardTaskRow[] = [];
  let teamTimeZones: Array<string | null> = [];

  if (taskIds.length) {
    const result = await db.query(
      `SELECT t.id, t.start_date, t.end_date, task_deadline_timezone(t.project_id) AS team_time_zone
       FROM tasks t
       WHERE t.id = ANY ($1::UUID[]);`,
      [taskIds]
    );
    tasks = result.rows as IGuardTaskRow[];
    teamTimeZones = tasks.map(task => task.team_time_zone);
    // Nothing to compare against: the write will not touch any task.
    if (!tasks.length) return null;
  } else if (request.projectId) {
    const result = await db.query(
      "SELECT task_deadline_timezone($1::UUID) AS team_time_zone;",
      [request.projectId]
    );
    const [row] = result.rows as Array<{ team_time_zone: string | null }>;
    teamTimeZones = [row?.team_time_zone ?? null];
  }

  const options: IPastDateOptions = {
    timeZones: [...teamTimeZones, await getUserTimeZone(request.userId), request.clientTimeZone],
    now: request.now,
  };

  const changes: ITaskDateChange[] = [];
  for (const field of fields) {
    if (tasks.length) {
      for (const task of tasks) changes.push({ field, next: request.dates[field], current: task[field] });
    } else {
      changes.push({ field, next: request.dates[field] });
    }
  }

  const violation = findPastTaskDateChange(changes, options);
  if (!violation) return null;

  return {
    code: TASK_DATE_IN_PAST_CODE,
    field: violation.field,
    message: await getPastTaskDateMessage(request.userId),
  };
}

/** "You can't set a date in the past" in the acting user's language. */
export async function getPastTaskDateMessage(userId?: string | null): Promise<string> {
  try {
    const locale = await I18nHelper.getUserLanguage(userId);
    const translated = I18nHelper.getFixedT(locale)("notifications:pastTaskDateNotAllowed", {
      defaultValue: TASK_DATE_IN_PAST_DEFAULT_MESSAGE,
    });
    return typeof translated === "string" && translated.trim() ? translated : TASK_DATE_IN_PAST_DEFAULT_MESSAGE;
  } catch {
    return TASK_DATE_IN_PAST_DEFAULT_MESSAGE;
  }
}

async function getUserTimeZone(userId?: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const result = await db.query(
      `SELECT tz.name
       FROM users u
                JOIN timezones tz ON tz.id = u.timezone_id
       WHERE u.id = $1::UUID
       LIMIT 1;`,
      [userId]
    );
    const [row] = result.rows as Array<{ name: string | null }>;
    return row?.name ?? null;
  } catch {
    return null;
  }
}
