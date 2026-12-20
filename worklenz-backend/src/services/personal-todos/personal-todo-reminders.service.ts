import { getUsersWanting } from "../notifications/notification-preferences";
import { PoolClient } from "pg";

import db from "../../config/db";
import { getBaseUrl } from "../../cron_jobs/helpers";
import { sendEmail } from "../../shared/email";
import { log_error } from "../../shared/utils";
import { NotificationsService } from "../notifications/notifications.service";

/**
 * Sends the reminders people set on their own to-dos: a bell notification (with socket and Web Push,
 * through NotificationsService) and an email when email notifications are on for their active team.
 * Each reminder goes out once (reminded_at); one that is more than a day late is marked and skipped,
 * so a server that was down for a while does not flood anyone. Soft-deleted to-dos older than a week
 * are purged here too (delete can be undone for a short while only).
 */

const LOCK_NAME = "worklenz-personal-todo-reminders";
const BATCH = 500;

interface IDueReminder {
  id: string;
  name: string;
  user_id: string;
  email: string | null;
  team_id: string | null;
  email_enabled: boolean | null;
  late: boolean;
}

export interface ITodoReminderRunResult {
  sent: number;
  skipped: number;
  emails: number;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildReminderEmail(name: string, url: string): { subject: string; html: string } {
  const safe = escapeHtml(name);
  return {
    subject: `Reminder: ${name.length > 80 ? `${name.slice(0, 77)}...` : name}`,
    html: `<p style="font-size:15px">Reminder: <b>${safe}</b></p>
<p><a href="${url}">Open your to-dos</a></p>
<p style="font-size:12px;color:#8c8c8c">You set this reminder on a to-do in Worklenz. You receive it by email because email notifications are turned on in your notification settings.</p>`,
  };
}

export async function processTodoReminders(now: Date = new Date()): Promise<ITodoReminderRunResult> {
  const outcome: ITodoReminderRunResult = { sent: 0, skipped: 0, emails: 0 };

  const due = await db.query(
    `SELECT ptl.id,
            ptl.name,
            ptl.user_id,
            u.email,
            u.active_team AS team_id,
            (SELECT ns.email_notifications_enabled
               FROM notification_settings ns
              WHERE ns.user_id = ptl.user_id AND ns.team_id = u.active_team) AS email_enabled,
            ptl.remind_at < $1::TIMESTAMPTZ - INTERVAL '1 day' AS late
       FROM personal_todo_list ptl
              JOIN users u ON u.id = ptl.user_id
      WHERE ptl.remind_at <= $1::TIMESTAMPTZ
        AND ptl.reminded_at IS NULL
        AND ptl.done IS FALSE
        AND ptl.deleted_at IS NULL
      ORDER BY ptl.remind_at
      LIMIT ${BATCH};`,
    [now.toISOString()]
  );

  const url = `${getBaseUrl()}/worklenz/home/todo`;
  for (const row of due.rows as IDueReminder[]) {
    // Claim it first: if two servers race, only the one whose UPDATE hits sends it.
    const claimed = await db.query(
      `UPDATE personal_todo_list SET reminded_at = $2::TIMESTAMPTZ WHERE id = $1 AND reminded_at IS NULL RETURNING id;`,
      [row.id, now.toISOString()]
    );
    if (!claimed.rowCount) continue;
    if (row.late || !row.team_id) {
      outcome.skipped++;
      continue;
    }

    try {
      await NotificationsService.createNotification({
        userId: row.user_id,
        teamId: row.team_id,
        message: `Reminder: <b>${escapeHtml(row.name)}</b>`,
        messageKey: "notifications.todoReminder",
        messageParams: { todo: row.name },
        notificationTypeKey: "TODO_REMINDER",
        taskId: null,
        projectId: null,
        url: "/worklenz/home/todo",
      });
      outcome.sent++;

      const isEmailed = row.email_enabled && row.email
        && (await getUsersWanting("todoReminders", "email", row.team_id, [row.user_id])).has(row.user_id);
      if (isEmailed && row.email) {
        const { subject, html } = buildReminderEmail(row.name, url);
        const messageId = await sendEmail({ to: [row.email], subject, html });
        if (messageId) outcome.emails++;
      }
    } catch (error) {
      log_error(error);
    }
  }

  await db.query(
    `DELETE FROM personal_todo_list WHERE deleted_at IS NOT NULL AND deleted_at < $1::TIMESTAMPTZ - INTERVAL '7 days';`,
    [now.toISOString()]
  );

  return outcome;
}

let isRunning = false;

/** Cron entry point: one run at a time per process and, through an advisory lock, per database. */
export async function runTodoRemindersJob(now: Date = new Date()): Promise<ITodoReminderRunResult | null> {
  if (isRunning) return null;
  isRunning = true;

  let lockClient: PoolClient | null = null;
  let hasLock = false;
  try {
    lockClient = await db.pool.connect();
    const lockResult = await lockClient.query("SELECT pg_try_advisory_lock(hashtext($1)) AS locked;", [LOCK_NAME]);
    hasLock = !!lockResult.rows[0]?.locked;
    if (!hasLock) return null;
    return await processTodoReminders(now);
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
