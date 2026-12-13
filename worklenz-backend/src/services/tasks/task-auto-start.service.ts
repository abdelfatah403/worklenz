import { Socket } from "socket.io";

import db from "../../config/db";
import { log_error } from "../../shared/utils";
import { SocketEvents } from "../../socket.io/events";
import { insertToActivityLogs } from "../activity-logs/activity-logs.service";
import { IActivityLogAttributeTypes, IActivityLogChangeType } from "../activity-logs/interfaces";

/**
 * Automatic start date.
 *
 * The database sets it: the tasks_status_id_change trigger gives a task without a start date today's date
 * the moment its status moves to the "doing" category (migration
 * 1794260080000_task_deadline_alerts_auto_start_late), so every way of changing a status is covered and an
 * existing start date is never overwritten.
 *
 * This service does what a trigger cannot: around a status change it finds the tasks whose start date was
 * just set, writes the usual "start date" entry to the task activity log (as the user who changed the
 * status) and tells the open client, with the same event a manual start-date change uses.
 */

export interface IAutoStartedTask {
  id: string;
  parent_task_id: string | null;
  /** YYYY-MM-DD, like the start-date socket event. */
  start_date: string;
  end_date: string | null;
}

const uniqueIds = (taskIds: Array<string | null | undefined>): string[] =>
  [...new Set(taskIds.filter((id): id is string => typeof id === "string" && id.length > 0))];

/** The tasks, among the given ones, that have no start date yet. */
export async function getTaskIdsWithoutStartDate(taskIds: Array<string | null | undefined>): Promise<string[]> {
  const ids = uniqueIds(taskIds);
  if (!ids.length) return [];
  const result = await db.query(
    `SELECT id FROM tasks WHERE id = ANY($1::UUID[]) AND start_date IS NULL`,
    [ids]
  );
  return result.rows.map((row: { id: string }) => row.id);
}

/**
 * The tasks, among those that had no start date before the status change, that have one now. Logs the
 * change for each (when the acting user is known).
 */
export async function collectAutoStartedTasks(
  candidateIds: string[],
  userId: string | null | undefined
): Promise<IAutoStartedTask[]> {
  if (!candidateIds.length) return [];

  const result = await db.query(
    `SELECT id,
            parent_task_id,
            TO_CHAR(start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS start_date,
            TO_CHAR(end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS end_date
     FROM tasks
     WHERE id = ANY($1::UUID[])
       AND start_date IS NOT NULL`,
    [candidateIds]
  );
  const started = result.rows as IAutoStartedTask[];

  if (userId) {
    for (const task of started) {
      await insertToActivityLogs({
        task_id: task.id,
        user_id: userId,
        attribute_type: IActivityLogAttributeTypes.START_DATE,
        log_type: IActivityLogChangeType.UPDATE,
        old_value: null,
        new_value: task.start_date,
      });
    }
  }

  return started;
}

/** Same payload as a manual start-date change, so every open view of the task updates. */
export function emitAutoStartedTasks(socket: Socket, tasks: IAutoStartedTask[]): void {
  for (const task of tasks) {
    socket.emit(SocketEvents.TASK_START_DATE_CHANGE.toString(), {
      id: task.id,
      start_date: task.start_date,
      parent_task: task.parent_task_id,
      end_date: task.end_date,
    });
  }
}

/**
 * Runs a status change and afterwards records (activity log) and announces (socket, when given) the start
 * dates it set automatically. The bookkeeping never fails the status change itself.
 */
export async function withAutoStartDate<T>(
  taskIds: Array<string | null | undefined>,
  userId: string | null | undefined,
  changeStatus: () => Promise<T>,
  socket?: Socket
): Promise<T> {
  let candidates: string[] = [];
  try {
    candidates = await getTaskIdsWithoutStartDate(taskIds);
  } catch (error) {
    log_error(error);
  }

  const outcome = await changeStatus();

  try {
    const started = await collectAutoStartedTasks(candidates, userId);
    if (socket) emitAutoStartedTasks(socket, started);
  } catch (error) {
    log_error(error);
  }

  return outcome;
}
