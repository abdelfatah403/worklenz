import { getUsersWanting } from "../notifications/notification-preferences";
import db from "../../config/db";
import { getBaseUrl } from "../../cron_jobs/helpers";
import { getUsersWhoCanViewTask } from "../../shared/assignee-task-scope";
import { sendEmail } from "../../shared/email";
import { getColor, log_error, sanitizePlainText } from "../../shared/utils";
import { NotificationsService } from "../notifications/notifications.service";

/**
 * Reporters of a task (task_reporters): people who follow it. They are told when they are added, when the
 * status changes and when someone comments. Nobody is told about their own action, someone who is already
 * told as an assignee is not told twice, and nobody is told about a task they may not open.
 *
 * tasks.reporter_id is something else: the person who created the task.
 */

export interface ITaskReporter {
  team_member_id: string;
  user_id: string | null;
  name: string;
  avatar_url: string | null;
  color_code?: string;
}

/** Someone who can be picked as a reporter: an active member of the task's project. */
export interface IReporterCandidate extends ITaskReporter {
  email: string | null;
  is_assignee: boolean;
}

export interface IReporterRecipient {
  user_id: string;
  team_id: string;
  name: string;
  email: string;
  socket_id: string;
  email_notifications_enabled: boolean;
}

const withColor = <T extends ITaskReporter>(row: T): T => ({ ...row, color_code: getColor(row.name) });

const uniqueIds = (ids: Array<string | null | undefined>): string[] =>
  [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];

export async function getTaskReporters(taskId: string): Promise<ITaskReporter[]> {
  const result = await db.query(
    `SELECT tr.team_member_id, u.id AS user_id, u.avatar_url, COALESCE(u.name, '') AS name
     FROM task_reporters tr
            JOIN team_members tm ON tm.id = tr.team_member_id
            LEFT JOIN users u ON u.id = tm.user_id
     WHERE tr.task_id = $1::UUID
     ORDER BY tr.created_at, u.name`,
    [taskId]
  );
  return (result.rows as ITaskReporter[]).map(withColor);
}

/** The people of the task's project who can be picked, current assignees marked. */
export async function getReporterCandidates(taskId: string): Promise<IReporterCandidate[]> {
  const result = await db.query(
    `SELECT tm.id AS team_member_id, u.id AS user_id, u.name, u.email::TEXT AS email, u.avatar_url,
            EXISTS(SELECT 1 FROM tasks_assignees ta WHERE ta.task_id = t.id AND ta.team_member_id = tm.id) AS is_assignee
     FROM tasks t
            JOIN project_members pm ON pm.project_id = t.project_id
            JOIN team_members tm ON tm.id = pm.team_member_id AND tm.active IS TRUE
            JOIN users u ON u.id = tm.user_id
     WHERE t.id = $1::UUID
     ORDER BY u.name`,
    [taskId]
  );
  return (result.rows as IReporterCandidate[]).map(withColor);
}

/**
 * Adds a reporter. Only an active member of the task's project can be one.
 * `added` is false when they already were, `allowed` when they can be one at all.
 */
export async function addTaskReporter(
  taskId: string,
  teamMemberId: string,
  actorId: string
): Promise<{ allowed: boolean; added: boolean }> {
  const result = await db.query(
    `WITH member AS (
       SELECT t.id AS task_id, tm.id AS team_member_id, pm.id AS project_member_id
       FROM tasks t
              JOIN project_members pm ON pm.project_id = t.project_id
              JOIN team_members tm ON tm.id = pm.team_member_id AND tm.active IS TRUE AND tm.user_id IS NOT NULL
       WHERE t.id = $1::UUID
         AND tm.id = $2::UUID
       LIMIT 1
     ), inserted AS (
       INSERT INTO task_reporters (task_id, team_member_id, project_member_id, added_by)
       SELECT task_id, team_member_id, project_member_id, $3::UUID FROM member
       ON CONFLICT (task_id, team_member_id) DO NOTHING
       RETURNING team_member_id
     )
     SELECT EXISTS(SELECT 1 FROM member) AS allowed, EXISTS(SELECT 1 FROM inserted) AS added`,
    [taskId, teamMemberId, actorId]
  );
  const added = result.rows[0]?.added === true;
  if (added) await touchTask(taskId);
  return { allowed: result.rows[0]?.allowed === true, added };
}

export async function removeTaskReporter(taskId: string, teamMemberId: string): Promise<boolean> {
  const result = await db.query(
    "DELETE FROM task_reporters WHERE task_id = $1::UUID AND team_member_id = $2::UUID RETURNING task_id",
    [taskId, teamMemberId]
  );
  if (!result.rows.length) return false;
  await touchTask(taskId);
  return true;
}

const touchTask = (taskId: string) => db.query("UPDATE tasks SET updated_at = NOW() WHERE id = $1::UUID", [taskId]);

/**
 * The reporters of a task to tell about something: active people with an account, without
 * `excludeUserIds` (the person who did it, people told another way), who may open the task.
 */
export async function getReporterRecipients(
  taskId: string,
  excludeUserIds: Array<string | null | undefined> = [],
  onlyTeamMemberId: string | null = null
): Promise<IReporterRecipient[]> {
  const result = await db.query(
    `SELECT u.id AS user_id, tm.team_id, u.name, COALESCE(u.email::TEXT, '') AS email,
            COALESCE(u.socket_id, '') AS socket_id,
            COALESCE(ns.email_notifications_enabled, FALSE) AS email_notifications_enabled
     FROM task_reporters tr
            JOIN team_members tm ON tm.id = tr.team_member_id AND tm.active IS TRUE
            JOIN users u ON u.id = tm.user_id
            LEFT JOIN notification_settings ns ON ns.user_id = u.id AND ns.team_id = tm.team_id
     WHERE tr.task_id = $1::UUID
       AND NOT (u.id = ANY ($2::UUID[]))
       AND ($3::UUID IS NULL OR tr.team_member_id = $3::UUID)`,
    [taskId, uniqueIds(excludeUserIds), onlyTeamMemberId]
  );
  const people = result.rows as IReporterRecipient[];
  if (!people.length) return [];
  const viewers = await getUsersWhoCanViewTask(people.map(person => person.user_id), taskId);
  return people.filter(person => viewers.has(person.user_id));
}

interface ITaskContext {
  name: string;
  project_id: string;
  project_name: string;
}

const getTaskContext = async (taskId: string): Promise<ITaskContext | null> => {
  const result = await db.query(
    `SELECT t.name, t.project_id, p.name AS project_name
     FROM tasks t JOIN projects p ON p.id = t.project_id
     WHERE t.id = $1::UUID`,
    [taskId]
  );
  return (result.rows[0] as ITaskContext | undefined) ?? null;
};

const getUserName = async (userId: string | null | undefined): Promise<string> => {
  if (!userId) return "Worklenz";
  const result = await db.query("SELECT name FROM users WHERE id = $1::UUID", [userId]);
  return sanitizePlainText(result.rows[0]?.name || "Worklenz");
};

interface IReporterMessage {
  message: string;
  messageKey: string;
  messageParams: Record<string, string>;
  notificationTypeKey: string;
  subject: string;
}

const send = async (
  people: IReporterRecipient[],
  taskId: string,
  task: ITaskContext,
  text: IReporterMessage
): Promise<void> => {
  const { subject, ...notification } = text;
  const emailed = await getUsersWanting(
    text.notificationTypeKey === "TASK_REPORTER_ADDED" ? "taskReporter" : "taskStatus",
    "email",
    people[0]?.team_id,
    people.map(person => person.user_id)
  );
  for (const person of people) {
    await NotificationsService.createNotification({
      ...notification,
      userId: person.user_id,
      teamId: person.team_id,
      socketId: person.socket_id,
      taskId,
      projectId: task.project_id,
    });
    if (person.email_notifications_enabled && person.email && emailed.has(person.user_id)) {
      const url = `${getBaseUrl()}/worklenz/projects/${task.project_id}?task=${taskId}&from=notification`;
      await sendEmail({
        to: [person.email],
        subject,
        html: `<p style="font-size:15px">${text.message}</p><p>${sanitizePlainText(task.project_name)}</p><p><a href="${url}">Open the task</a></p>`,
      });
    }
  }
};

/** "Sara added you as a reporter on Homepage". Never sent to someone who added themselves. */
export async function notifyReporterAdded(taskId: string, teamMemberId: string, actorId: string): Promise<void> {
  try {
    const people = await getReporterRecipients(taskId, [actorId], teamMemberId);
    if (!people.length) return;
    const [task, user] = await Promise.all([getTaskContext(taskId), getUserName(actorId)]);
    if (!task) return;
    const name = sanitizePlainText(task.name);
    await send(people, taskId, task, {
      message: `<b>${user}</b> added you as a reporter on <b>${name}</b>`,
      messageKey: "notifications.taskReporterAdded",
      messageParams: { user, task: name },
      notificationTypeKey: "TASK_REPORTER_ADDED",
      subject: `You are a reporter on "${task.name}"`,
    });
  } catch (error) {
    log_error(error);
  }
}

export interface IStatusChange {
  taskId: string;
  oldStatusId: string | null | undefined;
  newStatusId: string | null | undefined;
  /** Who changed it; null for an automatic change. */
  actorId: string | null | undefined;
}

export interface IStatusNotifyOptions {
  /**
   * What happens to the task's assignees, who have their own status notification on some paths:
   * "skip" (the caller tells them, so a reporter who is also an assignee is left out here),
   * "tell" (nobody else does: tell them here as well), or "ignore" (this path has never told assignees).
   */
  assignees?: "skip" | "tell" | "ignore";
}

const getAssigneeRecipients = async (taskId: string): Promise<IReporterRecipient[]> => {
  const result = await db.query(
    `SELECT u.id AS user_id, tm.team_id, u.name, COALESCE(u.email::TEXT, '') AS email,
            COALESCE(u.socket_id, '') AS socket_id, FALSE AS email_notifications_enabled
     FROM tasks_assignees ta
            JOIN team_members tm ON tm.id = ta.team_member_id AND tm.active IS TRUE
            JOIN users u ON u.id = tm.user_id
     WHERE ta.task_id = $1::UUID`,
    [taskId]
  );
  return result.rows as IReporterRecipient[];
};

/** "Sara moved Homepage from To do to Doing". Nothing when the status (or its name) did not change. */
export async function notifyStatusChange(change: IStatusChange, options: IStatusNotifyOptions = {}): Promise<void> {
  try {
    const { taskId, oldStatusId, newStatusId, actorId } = change;
    if (!taskId || !newStatusId || oldStatusId === newStatusId) return;

    const mode = options.assignees ?? "ignore";
    const assignees = mode === "ignore" ? [] : await getAssigneeRecipients(taskId);
    const reporters = await getReporterRecipients(taskId, [actorId, ...assignees.map(person => person.user_id)]);
    const people =
      mode === "tell" ? [...assignees.filter(person => person.user_id !== actorId), ...reporters] : reporters;
    if (!people.length) return;

    const [task, user, statuses] = await Promise.all([
      getTaskContext(taskId),
      getUserName(actorId),
      db.query("SELECT id, name FROM task_statuses WHERE id = ANY ($1::UUID[])", [uniqueIds([oldStatusId, newStatusId])]),
    ]);
    if (!task) return;
    const nameOf = (id: string | null | undefined) =>
      sanitizePlainText((statuses.rows as Array<{ id: string; name: string }>).find(row => row.id === id)?.name || "");
    const from = nameOf(oldStatusId);
    const to = nameOf(newStatusId);
    if (!to || from === to) return;

    const name = sanitizePlainText(task.name);
    await send(people, taskId, task, {
      message: from
        ? `<b>${user}</b> moved <b>${name}</b> from <b>${from}</b> to <b>${to}</b>`
        : `<b>${user}</b> moved <b>${name}</b> to <b>${to}</b>`,
      messageKey: from ? "notifications.taskStatusChanged" : "notifications.taskStatusSet",
      messageParams: from ? { user, task: name, from, to } : { user, task: name, to },
      notificationTypeKey: "TASK_STATUS_CHANGED",
      subject: `"${task.name}" is now ${to}`,
    });
  } catch (error) {
    log_error(error);
  }
}

const readStatuses = async (taskIds: string[], includeAssigned: boolean): Promise<Map<string, string | null>> => {
  const result = await db.query(
    `SELECT t.id, t.status_id
     FROM tasks t
     WHERE t.id = ANY ($1::UUID[])
       AND (EXISTS(SELECT 1 FROM task_reporters tr WHERE tr.task_id = t.id)
         ${includeAssigned ? "OR EXISTS(SELECT 1 FROM tasks_assignees ta WHERE ta.task_id = t.id)" : ""})`,
    [taskIds]
  );
  return new Map((result.rows as Array<{ id: string; status_id: string | null }>).map(row => [row.id, row.status_id]));
};

/**
 * Runs a change that may move tasks to another status (bulk edit, drag, paste, undo, automations) and
 * tells the reporters of the tasks that really moved. The notifications go out after the change and never
 * make it fail.
 */
export async function withStatusNotifications<T>(
  taskIds: Array<string | null | undefined>,
  actorId: string | null | undefined,
  run: () => Promise<T>,
  options: IStatusNotifyOptions = {}
): Promise<T> {
  const ids = uniqueIds(taskIds);
  const includeAssigned = options.assignees === "tell";
  let before = new Map<string, string | null>();
  if (ids.length) {
    try {
      before = await readStatuses(ids, includeAssigned);
    } catch (error) {
      log_error(error);
    }
  }

  const result = await run();

  if (before.size) {
    try {
      // Read now, so a later change is not taken for this one; send without keeping the caller waiting.
      const after = await readStatuses([...before.keys()], includeAssigned);
      const moved = [...after].filter(([taskId, statusId]) => before.get(taskId) !== statusId);
      void (async () => {
        for (const [taskId, newStatusId] of moved) {
          await notifyStatusChange({ taskId, oldStatusId: before.get(taskId), newStatusId, actorId }, options);
        }
      })();
    } catch (error) {
      log_error(error);
    }
  }
  return result;
}
