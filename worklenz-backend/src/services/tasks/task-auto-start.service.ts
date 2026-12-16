import { Socket } from "socket.io";

import db from "../../config/db";
import { log_error } from "../../shared/utils";
import { SocketEvents } from "../../socket.io/events";
import { insertToActivityLogs } from "../activity-logs/activity-logs.service";
import { IActivityLogAttributeTypes, IActivityLogChangeType } from "../activity-logs/interfaces";

/**
 * Automatic start date and start time.
 *
 * The database sets them: the tasks_status_id_change trigger gives a task without a start date today's date,
 * and a task without a start time the current time of day, the moment its status moves to the "doing"
 * category (migrations 1794260080000_task_deadline_alerts_auto_start_late and 1794260300000_task_start_time),
 * so every way of changing a status is covered. An existing start date or start time is never overwritten.
 *
 * This service does what a trigger cannot: around a status change it finds the tasks whose start date or
 * start time was just set, writes the usual "start date" entry to the task activity log for a new start date
 * (as the user who changed the status) and tells the open client, with the same event a manual start-date
 * change uses (plus the start time).
 */

export interface IAutoStartedTask {
  id: string;
  parent_task_id: string | null;
  /** YYYY-MM-DD, like the start-date socket event. */
  start_date: string | null;
  /** HH:mm, the time of day the task was started (like due_time); null when it has none. */
  start_time: string | null;
  end_date: string | null;
  /** True when this status change gave the task its start date (it had none before). */
  start_date_was_set: boolean;
}

const uniqueIds = (taskIds: Array<string | null | undefined>): string[] =>
  [...new Set(taskIds.filter((id): id is string => typeof id === "string" && id.length > 0))];

/** What a task lacked before a status change: the start date and/or the start time. */
export interface IMissingStart {
  noStartDate: Set<string>;
  noStartTime: Set<string>;
}

/** The tasks, among the given ones, that have no start date yet, and those that have no start time yet. */
export async function getMissingStarts(taskIds: Array<string | null | undefined>): Promise<IMissingStart> {
  const missing: IMissingStart = { noStartDate: new Set(), noStartTime: new Set() };
  const ids = uniqueIds(taskIds);
  if (!ids.length) return missing;

  const result = await db.query(
    `SELECT id, start_date IS NULL AS no_start_date, start_time IS NULL AS no_start_time
     FROM tasks
     WHERE id = ANY($1::UUID[])
       AND (start_date IS NULL OR start_time IS NULL)`,
    [ids]
  );
  for (const row of result.rows as Array<{ id: string; no_start_date: boolean; no_start_time: boolean }>) {
    if (row.no_start_date) missing.noStartDate.add(row.id);
    if (row.no_start_time) missing.noStartTime.add(row.id);
  }
  return missing;
}

/**
 * The tasks, among those that lacked a start date or start time before the status change, that have one now.
 * Logs a new start date for each (when the acting user is known).
 */
export async function collectAutoStartedTasks(
  missing: IMissingStart,
  userId: string | null | undefined
): Promise<IAutoStartedTask[]> {
  const candidateIds = uniqueIds([...missing.noStartDate, ...missing.noStartTime]);
  if (!candidateIds.length) return [];

  const result = await db.query(
    `SELECT id,
            parent_task_id,
            TO_CHAR(start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS start_date,
            TO_CHAR(start_time, 'HH24:MI') AS start_time,
            TO_CHAR(end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS end_date
     FROM tasks
     WHERE id = ANY($1::UUID[])
       AND (start_date IS NOT NULL OR start_time IS NOT NULL)`,
    [candidateIds]
  );

  const started: IAutoStartedTask[] = [];
  for (const row of result.rows as Array<Omit<IAutoStartedTask, "start_date_was_set">>) {
    const gotStartDate = missing.noStartDate.has(row.id) && !!row.start_date;
    const gotStartTime = missing.noStartTime.has(row.id) && !!row.start_time;
    if (!gotStartDate && !gotStartTime) continue;

    started.push({ ...row, start_date_was_set: gotStartDate });

    if (gotStartDate && userId) {
      await insertToActivityLogs({
        task_id: row.id,
        user_id: userId,
        attribute_type: IActivityLogAttributeTypes.START_DATE,
        log_type: IActivityLogChangeType.UPDATE,
        old_value: null,
        new_value: row.start_date,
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
      start_time: task.start_time,
      parent_task: task.parent_task_id,
      end_date: task.end_date,
    });
  }
}

/**
 * Runs a status change and afterwards records (activity log) and announces (socket, when given) the start
 * dates and start times it set automatically. The bookkeeping never fails the status change itself.
 */
export async function withAutoStartDate<T>(
  taskIds: Array<string | null | undefined>,
  userId: string | null | undefined,
  changeStatus: () => Promise<T>,
  socket?: Socket
): Promise<T> {
  let candidates: IMissingStart = { noStartDate: new Set(), noStartTime: new Set() };
  try {
    candidates = await getMissingStarts(taskIds);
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
