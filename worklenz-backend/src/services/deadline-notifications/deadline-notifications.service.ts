import { getUsersWanting } from "../notifications/notification-preferences";
import { PoolClient } from "pg";

import db from "../../config/db";
import { getBaseUrl } from "../../cron_jobs/helpers";
import { sendEmail } from "../../shared/email";
import { buildTaskPhaseIdsSql } from "../../shared/phase-owner";
import { log_error, sanitizePlainText } from "../../shared/utils";
import { NotificationsService } from "../notifications/notifications.service";
import {
  buildDeadlineMessage,
  DEADLINE_KINDS,
  DEADLINE_RECIPIENT_ROLES,
  DeadlineKind,
  formatDueLabel,
  getDeadlineConfig,
  getDueDeadlineKinds,
  IDeadlineConfig,
  IDeadlineRecipient,
  IDeadlineRecipientRow,
  resolveDeadlineRecipients,
} from "./deadline-rules";

/**
 * Task deadline reminders ("deadline approaching", "due today", "deadline passed").
 *
 * Who is notified, once per person:
 *   - the task's assignees;
 *   - their Team Lead: the member each assignee reports to (team_members.reports_to_member_id, the same
 *     hierarchy as Home > My Team and the Team Lead reports);
 *   - their Head: the member that Team Lead reports to, when there is one;
 *   - the owner of the task's phase (project_phase_assignees.is_owner; a subtask without a phase uses its
 *     parent's), while the project has phase assignees turned on;
 *   - the project's Project Manager(s): project members with the PROJECT_MANAGER access level.
 *
 * Delivery is the normal notification pipeline (bell + socket + Web Push through
 * NotificationsService.createNotification) plus one summary email per person and run for users who have
 * email notifications turned on in their notification settings.
 *
 * task_deadline_notifications records (task, kind, deadline) before anything is sent, so a reminder goes
 * out at most once per deadline, also with several backend instances; a changed due date is a new
 * deadline and re-arms the reminders. Done, archived and trashed tasks and archived or trashed projects are
 * skipped. See deadline-rules.ts for the timing and the environment variables.
 */

const LOCK_NAME = "worklenz-task-deadline-notifications";

const log = (value: string) => console.log("deadline-notifications-job:", value);

export interface IDeadlineCandidate {
  id: string;
  name: string;
  project_id: string;
  project_name: string;
  team_id: string;
  due_date: string;
  due_time: string | null;
  timezone: string;
  deadline: Date;
  sent_kinds: string[];
}

export interface IDeadlineRunResult {
  candidates: number;
  reminders: number;
  notifications: number;
  emails: number;
}

interface IEmailLine {
  kind: DeadlineKind;
  html: string;
  url: string;
}

const CANDIDATES_SQL = `
  SELECT t.id,
         t.name,
         t.project_id,
         p.name AS project_name,
         p.team_id,
         TO_CHAR(t.end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS due_date,
         TO_CHAR(t.due_time, 'HH24:MI') AS due_time,
         z.timezone,
         d.deadline,
         COALESCE((SELECT ARRAY_AGG(n.kind)
                   FROM task_deadline_notifications n
                   WHERE n.task_id = t.id
                     AND n.due_at = d.deadline), ARRAY []::TEXT[]) AS sent_kinds
  FROM tasks t
         JOIN projects p ON p.id = t.project_id
         JOIN task_statuses ts ON ts.id = t.status_id
         JOIN sys_task_status_categories stc ON stc.id = ts.category_id
         CROSS JOIN LATERAL (SELECT task_deadline_timezone(t.project_id) AS timezone) z
         CROSS JOIN LATERAL (SELECT task_deadline_at(t.end_date, t.due_time, z.timezone) AS deadline) d
  WHERE t.end_date IS NOT NULL
    AND t.archived IS FALSE
    AND t.deleted_at IS NULL
    AND t.completed_at IS NULL
    AND stc.is_done IS FALSE
    AND p.archived_for_team IS FALSE
    AND p.deleted_at IS NULL
    AND t.end_date >= $1::TIMESTAMPTZ - ($2::INT + 48) * INTERVAL '1 hour'
    AND t.end_date <= $1::TIMESTAMPTZ + ($3::INT + 72) * INTERVAL '1 hour'
  ORDER BY d.deadline, t.id
`;

/**
 * Everyone connected to the task, one row per (person, role). Only active team members; people who
 * archived the project for themselves are left out.
 */
const RECIPIENTS_SQL = `
  WITH assignees AS (
    SELECT tm.id, tm.user_id, tm.reports_to_member_id
    FROM tasks_assignees ta
           JOIN team_members tm ON tm.id = ta.team_member_id
    WHERE ta.task_id = $1::UUID
      AND tm.active IS TRUE
  ),
  leads AS (
    SELECT DISTINCT l.id, l.user_id, l.reports_to_member_id
    FROM assignees a
           JOIN team_members l ON l.id = a.reports_to_member_id
    WHERE l.active IS TRUE
  ),
  heads AS (
    SELECT DISTINCT h.id, h.user_id
    FROM leads l
           JOIN team_members h ON h.id = l.reports_to_member_id
    WHERE h.active IS TRUE
  ),
  managers AS (
    SELECT DISTINCT tm.id, tm.user_id
    FROM project_members pm
           JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
           JOIN team_members tm ON tm.id = pm.team_member_id
    WHERE pm.project_id = $2::UUID
      AND pal.key = 'PROJECT_MANAGER'
      AND tm.active IS TRUE
  ),
  phase_owners AS (
    SELECT DISTINCT tm.id, tm.user_id
    FROM project_phase_assignees ppa
           JOIN project_phases pp ON pp.id = ppa.phase_id
           JOIN projects p ON p.id = pp.project_id
           JOIN team_members tm ON tm.id = ppa.team_member_id
    WHERE ppa.is_owner IS TRUE
      AND pp.project_id = $2::UUID
      AND p.phase_assignees_enabled IS TRUE
      AND ppa.phase_id IN (${buildTaskPhaseIdsSql("$1::UUID")})
      AND tm.active IS TRUE
  ),
  everyone AS (
    SELECT '${DEADLINE_RECIPIENT_ROLES.ASSIGNEE}' AS role, id, user_id FROM assignees
    UNION ALL
    SELECT '${DEADLINE_RECIPIENT_ROLES.TEAM_LEAD}', id, user_id FROM leads
    UNION ALL
    SELECT '${DEADLINE_RECIPIENT_ROLES.HEAD}', id, user_id FROM heads
    UNION ALL
    SELECT '${DEADLINE_RECIPIENT_ROLES.PHASE_OWNER}', id, user_id FROM phase_owners
    UNION ALL
    SELECT '${DEADLINE_RECIPIENT_ROLES.PROJECT_MANAGER}', id, user_id FROM managers
  )
  SELECT e.role,
         e.id AS team_member_id,
         e.user_id,
         u.email,
         (SELECT ns.email_notifications_enabled
          FROM notification_settings ns
          WHERE ns.user_id = e.user_id
            AND ns.team_id = $3::UUID) AS email_notifications_enabled
  FROM everyone e
         LEFT JOIN users u ON u.id = e.user_id
  WHERE e.user_id IS NULL
     OR NOT EXISTS (SELECT 1
                    FROM archived_projects ap
                    WHERE ap.project_id = $2::UUID
                      AND ap.user_id = e.user_id)
`;

const ASSIGNEE_NAMES_SQL = `
  SELECT COALESCE(STRING_AGG(COALESCE(u.name, ei.name, u.email, ei.email), ', ' ORDER BY COALESCE(u.name, ei.name, u.email, ei.email)), '') AS names
  FROM tasks_assignees ta
         JOIN team_members tm ON tm.id = ta.team_member_id
         LEFT JOIN users u ON u.id = tm.user_id
         LEFT JOIN LATERAL (SELECT name, email FROM email_invitations WHERE team_member_id = tm.id LIMIT 1) ei ON TRUE
  WHERE ta.task_id = $1::UUID
`;

export const getDeadlineCandidates = async (now: Date, config: IDeadlineConfig): Promise<IDeadlineCandidate[]> => {
  const result = await db.query(CANDIDATES_SQL, [
    now.toISOString(),
    Math.ceil(config.passedMaxAgeHours),
    Math.ceil(config.leadHours),
  ]);
  return result.rows as IDeadlineCandidate[];
};

export const getDeadlineRecipients = async (task: IDeadlineCandidate): Promise<IDeadlineRecipient[]> => {
  const result = await db.query(RECIPIENTS_SQL, [task.id, task.project_id, task.team_id]);
  return resolveDeadlineRecipients(result.rows as IDeadlineRecipientRow[]);
};

/**
 * Records that this reminder is being sent. False when it already was (by an earlier run or by another
 * backend instance), in which case nothing must be sent.
 */
export const claimDeadlineReminder = async (taskId: string, kind: DeadlineKind, deadline: Date): Promise<string | null> => {
  const result = await db.query(
    `INSERT INTO task_deadline_notifications (task_id, kind, due_at)
     VALUES ($1::UUID, $2, $3::TIMESTAMPTZ)
     ON CONFLICT (task_id, kind, due_at) DO NOTHING
     RETURNING id`,
    [taskId, kind, deadline.toISOString()]
  );
  return result.rows[0]?.id ?? null;
};

const EMAIL_SUBJECTS: Record<DeadlineKind, string> = {
  [DEADLINE_KINDS.APPROACHING]: "Task deadlines approaching on Worklenz",
  [DEADLINE_KINDS.DUE_TODAY]: "Tasks due today on Worklenz",
  [DEADLINE_KINDS.PASSED]: "Task deadlines passed on Worklenz",
};

const KIND_PRIORITY: DeadlineKind[] = [DEADLINE_KINDS.PASSED, DEADLINE_KINDS.DUE_TODAY, DEADLINE_KINDS.APPROACHING];

export const buildDeadlineEmail = (lines: IEmailLine[]): { subject: string; html: string } => {
  const mainKind = KIND_PRIORITY.find(kind => lines.some(line => line.kind === kind)) ?? DEADLINE_KINDS.APPROACHING;
  const items = lines
    .map(line => `<li style="margin-bottom:8px">${line.html} &ndash; <a href="${encodeURI(line.url)}">Open task</a></li>`)
    .join("");
  const settingsUrl = encodeURI(`${getBaseUrl()}/worklenz/settings/notifications`);

  return {
    subject: EMAIL_SUBJECTS[mainKind],
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f1f1f">
<p>${EMAIL_SUBJECTS[mainKind]}:</p>
<ul style="padding-left:20px">${items}</ul>
<p style="font-size:12px;color:#8c8c8c">You receive this email because email notifications are turned on in your Worklenz <a href="${settingsUrl}">notification settings</a>.</p>
</div>`,
  };
};

async function sendReminder(
  task: IDeadlineCandidate,
  kind: DeadlineKind,
  config: IDeadlineConfig,
  emailQueue: Map<string, IEmailLine[]>
): Promise<number> {
  const recipients = await getDeadlineRecipients(task);
  if (!recipients.length) return 0;

  const namesResult = await db.query(ASSIGNEE_NAMES_SQL, [task.id]);
  const assignees = sanitizePlainText(namesResult.rows[0]?.names ?? "");
  const taskName = sanitizePlainText(task.name);
  const projectName = sanitizePlainText(task.project_name);
  const due = formatDueLabel(task.due_date, task.due_time);
  const url = `${getBaseUrl()}/worklenz/projects/${task.project_id}?task=${task.id}`;

  const emailed = await getUsersWanting("taskDeadlines", "email", task.team_id, recipients.map(({ userId }) => userId));
  for (const recipient of recipients) {
    const content = buildDeadlineMessage({
      kind,
      task: taskName,
      project: projectName,
      due,
      assignees,
      isAssignee: recipient.role === DEADLINE_RECIPIENT_ROLES.ASSIGNEE,
    });

    await NotificationsService.createNotification({
      userId: recipient.userId,
      teamId: task.team_id,
      message: content.message,
      messageKey: content.messageKey,
      messageParams: content.messageParams,
      notificationTypeKey: content.notificationTypeKey,
      taskId: task.id,
      projectId: task.project_id,
    });

    if (config.emailEnabled && recipient.emailEnabled && recipient.email && emailed.has(recipient.userId)) {
      const lines = emailQueue.get(recipient.email) ?? [];
      lines.push({ kind, html: content.message, url });
      emailQueue.set(recipient.email, lines);
    }
  }

  return recipients.length;
}

/** One pass over the open tasks with a deadline around now. Exported for tests; the job adds the lock. */
export async function processDeadlineNotifications(
  now: Date = new Date(),
  config: IDeadlineConfig = getDeadlineConfig()
): Promise<IDeadlineRunResult> {
  const outcome: IDeadlineRunResult = { candidates: 0, reminders: 0, notifications: 0, emails: 0 };
  const candidates = await getDeadlineCandidates(now, config);
  outcome.candidates = candidates.length;

  const emailQueue = new Map<string, IEmailLine[]>();

  for (const task of candidates) {
    const deadline = new Date(task.deadline);
    const dueKinds = getDueDeadlineKinds(
      { deadline, dueDate: task.due_date, hasDueTime: !!task.due_time, timezone: task.timezone },
      now,
      config
    ).filter(kind => !(task.sent_kinds || []).includes(kind));

    for (const kind of dueKinds) {
      try {
        const claimId = await claimDeadlineReminder(task.id, kind, deadline);
        if (!claimId) continue;

        const sent = await sendReminder(task, kind, config, emailQueue);
        outcome.reminders++;
        outcome.notifications += sent;
        await db.query(`UPDATE task_deadline_notifications SET recipients_count = $2 WHERE id = $1::UUID`, [claimId, sent]);
      } catch (error) {
        log_error(error);
      }
    }
  }

  for (const [email, lines] of emailQueue) {
    try {
      const { subject, html } = buildDeadlineEmail(lines);
      const messageId = await sendEmail({ to: [email], subject, html });
      if (messageId) outcome.emails++;
    } catch (error) {
      log_error(error);
    }
  }

  return outcome;
}

let isRunning = false;

/** Cron entry point: one run at a time per process and, through an advisory lock, per database. */
export async function runDeadlineNotificationsJob(now: Date = new Date()): Promise<IDeadlineRunResult | null> {
  if (isRunning) return null;
  isRunning = true;

  let lockClient: PoolClient | null = null;
  let hasLock = false;
  try {
    lockClient = await db.pool.connect();
    const lockResult = await lockClient.query("SELECT pg_try_advisory_lock(hashtext($1)) AS locked;", [LOCK_NAME]);
    hasLock = !!lockResult.rows[0]?.locked;
    if (!hasLock) return null;

    const outcome = await processDeadlineNotifications(now);
    if (outcome.reminders > 0) {
      log(`(cron) ${outcome.reminders} reminders, ${outcome.notifications} notifications, ${outcome.emails} emails.`);
    }
    return outcome;
  } catch (error) {
    log_error(error);
    return null;
  } finally {
    if (hasLock && lockClient) {
      try {
        await lockClient.query("SELECT pg_advisory_unlock(hashtext($1));", [LOCK_NAME]);
      } catch (error) {
        log_error(error);
      }
    }
    lockClient?.release();
    isRunning = false;
  }
}
