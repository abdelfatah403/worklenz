import moment from "moment-timezone";

/**
 * Pure rules of the task deadline reminders (no database access): when each reminder is due and who
 * receives it. The job that applies them is deadline-notifications.service.ts.
 */

export const DEADLINE_KINDS = {
  APPROACHING: "approaching",
  DUE_TODAY: "due_today",
  PASSED: "passed",
} as const;

export type DeadlineKind = typeof DEADLINE_KINDS[keyof typeof DEADLINE_KINDS];

export const DEADLINE_RECIPIENT_ROLES = {
  ASSIGNEE: "assignee",
  TEAM_LEAD: "team_lead",
  HEAD: "head",
  PHASE_OWNER: "phase_owner",
  PROJECT_MANAGER: "project_manager",
} as const;

export type DeadlineRecipientRole = typeof DEADLINE_RECIPIENT_ROLES[keyof typeof DEADLINE_RECIPIENT_ROLES];

export interface IDeadlineConfig {
  enabled: boolean;
  cron: string;
  /** How long before the deadline the "approaching" reminder goes out. */
  leadHours: number;
  /** Local hour (team timezone) of the morning reminders for tasks that have a due date but no due time. */
  reminderHour: number;
  /** A "deadline passed" notice is only sent while the deadline is at most this old. */
  passedMaxAgeHours: number;
  emailEnabled: boolean;
}

const DEFAULT_CRON = "*/15 * * * *";
const DEFAULT_LEAD_HOURS = 24;
const DEFAULT_REMINDER_HOUR = 9;
const DEFAULT_PASSED_MAX_AGE_HOURS = 48;

const readNumber = (value: string | undefined, fallback: number, min: number, max: number): number => {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
};

/**
 * Environment:
 *   DEADLINE_NOTIFICATIONS_ENABLED        "false" turns the job off (default on).
 *   DEADLINE_NOTIFICATIONS_CRON           schedule, default every 15 minutes.
 *   DEADLINE_APPROACHING_LEAD_HOURS       default 24.
 *   DEADLINE_REMINDER_HOUR                default 9 (09:00 in the team's timezone).
 *   DEADLINE_PASSED_MAX_AGE_HOURS         default 48.
 *   DEADLINE_NOTIFICATIONS_EMAIL_ENABLED  "false" keeps the reminders in-app/push only (default on).
 */
export const getDeadlineConfig = (env: NodeJS.ProcessEnv = process.env): IDeadlineConfig => ({
  enabled: env.DEADLINE_NOTIFICATIONS_ENABLED !== "false",
  cron: env.DEADLINE_NOTIFICATIONS_CRON?.trim() || DEFAULT_CRON,
  leadHours: readNumber(env.DEADLINE_APPROACHING_LEAD_HOURS, DEFAULT_LEAD_HOURS, 1, 24 * 14),
  reminderHour: Math.floor(readNumber(env.DEADLINE_REMINDER_HOUR, DEFAULT_REMINDER_HOUR, 0, 23)),
  passedMaxAgeHours: readNumber(env.DEADLINE_PASSED_MAX_AGE_HOURS, DEFAULT_PASSED_MAX_AGE_HOURS, 1, 24 * 60),
  emailEnabled: env.DEADLINE_NOTIFICATIONS_EMAIL_ENABLED !== "false",
});

export interface IDeadlineTiming {
  /** The deadline instant (task_deadline_at in SQL). */
  deadline: Date;
  /** The due date as shown in the app, YYYY-MM-DD. */
  dueDate: string;
  hasDueTime: boolean;
  timezone: string;
}

const safeZone = (timezone: string): string => (moment.tz.zone(timezone) ? timezone : "UTC");

/**
 * The reminders that are due right now for one deadline (before looking at what was already sent).
 *
 * - approaching: from `leadHours` before the deadline. A task with only a due date has its deadline at the
 *   end of that day, so its reminder goes out at `reminderHour` on the morning of the day before (with the
 *   default 24 hours; N days before for a longer lead time) instead of at midnight.
 * - due_today: from `reminderHour` on the due day, until the deadline.
 * - passed: from the deadline, for `passedMaxAgeHours` (so switching the feature on does not announce
 *   every old overdue task).
 *
 * At most one of the three is due at any moment, so a task created late gets the reminder that still
 * makes sense and not the earlier ones.
 */
export const getDueDeadlineKinds = (timing: IDeadlineTiming, now: Date, config: IDeadlineConfig): DeadlineKind[] => {
  const deadlineMs = timing.deadline.getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(deadlineMs)) return [];

  if (nowMs >= deadlineMs) {
    return nowMs - deadlineMs < config.passedMaxAgeHours * 3600_000 ? [DEADLINE_KINDS.PASSED] : [];
  }

  const zone = safeZone(timing.timezone);
  const dueDayMorning = moment.tz(timing.dueDate, "YYYY-MM-DD", true, zone).hour(config.reminderHour);
  if (!dueDayMorning.isValid()) return [];

  const dueTodayMs = dueDayMorning.valueOf();
  if (dueTodayMs < deadlineMs && nowMs >= dueTodayMs) return [DEADLINE_KINDS.DUE_TODAY];

  const approachingMs = timing.hasDueTime
    ? deadlineMs - config.leadHours * 3600_000
    : dueDayMorning.clone().subtract(Math.max(1, Math.ceil(config.leadHours / 24)), "days").valueOf();

  return nowMs >= approachingMs ? [DEADLINE_KINDS.APPROACHING] : [];
};

export interface IDeadlineRecipientRow {
  role: DeadlineRecipientRole;
  user_id: string | null;
  team_member_id: string;
  email?: string | null;
  email_notifications_enabled?: boolean | null;
}

export interface IDeadlineRecipient {
  userId: string;
  role: DeadlineRecipientRole;
  email: string | null;
  emailEnabled: boolean;
}

const ROLE_ORDER: DeadlineRecipientRole[] = [
  DEADLINE_RECIPIENT_ROLES.ASSIGNEE,
  DEADLINE_RECIPIENT_ROLES.TEAM_LEAD,
  DEADLINE_RECIPIENT_ROLES.HEAD,
  DEADLINE_RECIPIENT_ROLES.PHASE_OWNER,
  DEADLINE_RECIPIENT_ROLES.PROJECT_MANAGER,
];

/**
 * One entry per person: someone who is, say, both the assignee's Team Lead and the project's Project
 * Manager is notified once, under the role closest to the task (assignee, then Team Lead, Head, phase
 * owner, Project Manager). Members without a user account yet (pending invitations) are skipped.
 */
export const resolveDeadlineRecipients = (rows: IDeadlineRecipientRow[]): IDeadlineRecipient[] => {
  const byUser = new Map<string, IDeadlineRecipient>();
  const sorted = [...rows].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));

  for (const row of sorted) {
    if (!row.user_id || byUser.has(row.user_id)) continue;
    byUser.set(row.user_id, {
      userId: row.user_id,
      role: row.role,
      email: row.email ?? null,
      emailEnabled: row.email_notifications_enabled === true,
    });
  }

  return [...byUser.values()];
};

/** "2026-12-14" or "2026-12-14 15:00": language neutral, the same in every locale. */
export const formatDueLabel = (dueDate: string, dueTime: string | null): string =>
  dueTime ? `${dueDate} ${dueTime.substring(0, 5)}` : dueDate;

const MESSAGE_KEYS: Record<DeadlineKind, string> = {
  [DEADLINE_KINDS.APPROACHING]: "deadlineApproaching",
  [DEADLINE_KINDS.DUE_TODAY]: "deadlineDueToday",
  [DEADLINE_KINDS.PASSED]: "deadlinePassed",
};

const NOTIFICATION_TYPE_KEYS: Record<DeadlineKind, string> = {
  [DEADLINE_KINDS.APPROACHING]: "TASK_DEADLINE_APPROACHING",
  [DEADLINE_KINDS.DUE_TODAY]: "TASK_DEADLINE_DUE_TODAY",
  [DEADLINE_KINDS.PASSED]: "TASK_DEADLINE_PASSED",
};

export interface IDeadlineMessage {
  /** English fallback (already safe HTML: the names passed in must be sanitized plain text). */
  message: string;
  messageKey: string;
  messageParams: Record<string, string>;
  notificationTypeKey: string;
}

export interface IDeadlineMessageInput {
  kind: DeadlineKind;
  task: string;
  project: string;
  due: string;
  /** Names of the assignees; shown to everyone who is not an assignee. */
  assignees: string;
  isAssignee: boolean;
}

/**
 * The notification text. Assignees read "… is due on …"; everyone else also sees who it is assigned to
 * (when it is assigned to anyone). The key is translated in the frontend `notifications` namespace.
 */
export const buildDeadlineMessage = (input: IDeadlineMessageInput): IDeadlineMessage => {
  const withAssignee = !input.isAssignee && !!input.assignees;
  const task = `<b>${input.task}</b>`;
  const project = `<b>${input.project}</b>`;
  const due = `<b>${input.due}</b>`;
  const suffix = withAssignee ? ` (assigned to <b>${input.assignees}</b>)` : "";

  const texts: Record<DeadlineKind, string> = {
    [DEADLINE_KINDS.APPROACHING]: `Deadline approaching: ${task} in ${project} is due on ${due}${suffix}`,
    [DEADLINE_KINDS.DUE_TODAY]: `Due today: ${task} in ${project} is due on ${due}${suffix}`,
    [DEADLINE_KINDS.PASSED]: `Deadline passed: ${task} in ${project} was due on ${due} and is not done${suffix}`,
  };

  const messageParams: Record<string, string> = { task: input.task, project: input.project, due: input.due };
  if (withAssignee) messageParams.assignee = input.assignees;

  return {
    message: texts[input.kind],
    messageKey: `notifications.${MESSAGE_KEYS[input.kind]}${withAssignee ? "For" : ""}`,
    messageParams,
    notificationTypeKey: NOTIFICATION_TYPE_KEYS[input.kind],
  };
};
