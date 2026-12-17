/**
 * Pure rules for personal to-dos: which fields a client may write, how they are cleaned, and when a
 * repeating to-do comes back. No database here, so the controller and its tests share one copy.
 */

export const TODO_REPEATS = ["daily", "weekdays", "weekly", "monthly", "yearly"] as const;
export type TodoRepeat = typeof TODO_REPEATS[number];

export const TODO_NAME_MAX = 100;
export const TODO_NOTES_MAX = 5000;
export const TODO_STEPS_MAX = 50;
export const TODO_STEP_NAME_MAX = 200;
export const TODO_LIST_NAME_MAX = 50;

export interface ITodoStep {
  id: string;
  name: string;
  done: boolean;
}

export interface ITodoPatch {
  name?: string;
  due_date?: string | null;
  remind_at?: string | null;
  repeat?: TodoRepeat | null;
  important?: boolean;
  pinned?: boolean;
  list_id?: string | null;
  notes?: string | null;
  steps?: ITodoStep[];
  task_id?: string | null;
  sort_order?: number;
  done?: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isColor(value: unknown): value is string {
  return typeof value === "string" && COLOR_RE.test(value);
}

/** YYYY-MM-DD that is a real calendar day. */
export function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function cleanSteps(value: unknown): ITodoStep[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const steps: ITodoStep[] = [];
  for (const raw of value.slice(0, TODO_STEPS_MAX)) {
    if (!raw || typeof raw !== "object") continue;
    const name = cleanText((raw as ITodoStep).name, TODO_STEP_NAME_MAX);
    if (!name) continue;
    const id = typeof (raw as ITodoStep).id === "string" && (raw as ITodoStep).id
      ? String((raw as ITodoStep).id).slice(0, 40)
      : `s${steps.length + 1}`;
    steps.push({ id, name, done: !!(raw as ITodoStep).done });
  }
  return steps;
}

/**
 * Keeps only the fields a client may set, each in a safe shape. Unknown keys and bad values are
 * dropped (not errors), so an old client sending extra fields still works. `name` is returned only
 * when non-empty.
 */
export function cleanTodoPatch(body: Record<string, unknown> | undefined | null): ITodoPatch {
  const input = body ?? {};
  const patch: ITodoPatch = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);

  if (has("name")) {
    const name = cleanText(input.name, TODO_NAME_MAX);
    if (name) patch.name = name;
  }
  if (has("due_date")) {
    if (input.due_date === null || input.due_date === "") patch.due_date = null;
    else if (isDateOnly(input.due_date)) patch.due_date = input.due_date;
  }
  if (has("remind_at")) {
    if (input.remind_at === null || input.remind_at === "") patch.remind_at = null;
    else if (typeof input.remind_at === "string" && !Number.isNaN(Date.parse(input.remind_at))) {
      patch.remind_at = new Date(input.remind_at).toISOString();
    }
  }
  if (has("repeat")) {
    if (input.repeat === null || input.repeat === "") patch.repeat = null;
    else if (TODO_REPEATS.includes(input.repeat as TodoRepeat)) patch.repeat = input.repeat as TodoRepeat;
  }
  if (has("important")) patch.important = !!input.important;
  if (has("pinned")) patch.pinned = !!input.pinned;
  if (has("list_id")) {
    if (input.list_id === null || input.list_id === "") patch.list_id = null;
    else if (isUuid(input.list_id)) patch.list_id = input.list_id;
  }
  if (has("notes")) {
    if (typeof input.notes === "string") {
      const notes = input.notes.trim().slice(0, TODO_NOTES_MAX);
      patch.notes = notes || null;
    } else if (input.notes === null) patch.notes = null;
  }
  if (has("steps")) {
    const steps = cleanSteps(input.steps);
    if (steps) patch.steps = steps;
  }
  if (has("task_id")) {
    if (input.task_id === null || input.task_id === "") patch.task_id = null;
    else if (isUuid(input.task_id)) patch.task_id = input.task_id;
  }
  if (has("sort_order") && typeof input.sort_order === "number" && Number.isFinite(input.sort_order)) {
    patch.sort_order = input.sort_order;
  }
  if (has("done")) patch.done = !!input.done;
  return patch;
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addMonthsClamped(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const d = date.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, lastDay)));
}

/**
 * The day a repeating to-do comes back after it is done. Counts from its own day, or from `today`
 * when it had none; a day already in the past rolls forward until it is after `today`, so ticking an
 * old daily to-do does not bring back a string of overdue copies.
 */
export function nextRepeatDate(repeat: TodoRepeat, from: string | null, today: string): string {
  const base = from && isDateOnly(from) ? from : today;
  let date = new Date(`${base}T00:00:00Z`);
  const step = (d: Date): Date => {
    switch (repeat) {
      case "daily":
        return new Date(d.getTime() + 86400000);
      case "weekdays": {
        let next = new Date(d.getTime() + 86400000);
        while (next.getUTCDay() === 0 || next.getUTCDay() === 6) next = new Date(next.getTime() + 86400000);
        return next;
      }
      case "weekly":
        return new Date(d.getTime() + 7 * 86400000);
      case "monthly":
        return addMonthsClamped(d, 1);
      case "yearly":
        return addMonthsClamped(d, 12);
      default:
        return new Date(d.getTime() + 86400000);
    }
  };
  date = step(date);
  // Guard: at most ~2 years of steps, then jump to the day after today.
  for (let i = 0; toDateOnly(date) <= today && i < 800; i++) date = step(date);
  if (toDateOnly(date) <= today) date = step(new Date(`${today}T00:00:00Z`));
  return toDateOnly(date);
}

/** Moves a reminder by the same number of days its to-do moved, keeping the time of day. */
export function shiftReminder(remindAt: string | null, fromDate: string | null, toDate: string): string | null {
  if (!remindAt) return null;
  const at = new Date(remindAt);
  if (Number.isNaN(at.getTime())) return null;
  const from = fromDate && isDateOnly(fromDate) ? fromDate : toDateOnly(at);
  const days = Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
  return new Date(at.getTime() + days * 86400000).toISOString();
}
