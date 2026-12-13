import { Server, Socket } from "socket.io";
import { log_error, notifyProjectUpdates, getLoggedInUserIdFromSocket } from "../util";
import db from "../../config/db";
import { SocketEvents } from "../events";
import moment from "moment";
import momentTime from "moment-timezone";
import { getTaskDetails, logEndDateChange, logStartDateChange } from "../../services/activity-logs/activity-logs.service";
import { logUnauthorizedSocketAccess, verifyNonGuestTaskAccessSocket } from "../authorization";
import { canUserEditTask } from "../../shared/assignee-task-scope";
import { ISocketSession } from "../../interfaces/socket-session";
import { IPassportSession } from "../../interfaces/passport-session";
import { RESTRICTED_TASK_FIELDS, rejectRestrictedFieldChangeSocket } from "../../shared/task-edit-restrictions";
import { checkTaskDatesNotInPast } from "../../shared/task-past-date-guard";

export async function on_gannt_drag_change(_io: Server, socket: Socket, data?: string) {
  try {
    const body = JSON.parse(data as string);
    if (!await verifyNonGuestTaskAccessSocket(socket, body.task_id)) return;

    // ── Access control ────────────────────────────────────────────────────────
    // User must be able to edit this task (not just view it) — mirrors
    // on_schedule_task_drag_change.ts's assignee-scope gate.
    const userId = getLoggedInUserIdFromSocket(socket);
    const { session } = socket.request as ISocketSession;
    const sessionUser = session?.passport?.user as IPassportSession | undefined;

    const mayEdit = await canUserEditTask(userId, body.task_id, sessionUser);
    if (!mayEdit) {
      logUnauthorizedSocketAccess(socket, "GANNT_DRAG_CHANGE", "task", body.task_id);
      return;
    }

    // Members cannot change task dates (task-edit-restrictions.ts).
    if (await rejectRestrictedFieldChangeSocket(socket, userId, body.task_id, RESTRICTED_TASK_FIELDS.DATES)) return;

    const chartStartDate = moment(body.chart_start);

    const taskStartDate = chartStartDate.add(body.from_start, "days");
    const taskEndDate = moment(taskStartDate).add(body.task_duration - 1, "days");

    const task_start_date_data = await getTaskDetails(body.task_id, "start_date");
    const task_end_date_data = await getTaskDetails(body.task_id, "end_date");

    // A drag cannot move a date to a day before today (dates that stay where they are may be in the past).
    const pastDate = await checkTaskDatesNotInPast({
      userId,
      taskIds: [body.task_id],
      dates: { start_date: taskStartDate.toDate(), end_date: taskEndDate.toDate() }
    });
    if (pastDate) {
      socket.emit(SocketEvents.GANNT_DRAG_CHANGE.toString(), {
        task_id: body.task_id,
        rejected: true,
        error_code: pastDate.code,
        message: pastDate.message
      });
      return;
    }

    const q = `UPDATE tasks SET start_date = $2, end_date = $3 WHERE id = $1 RETURNING start_date, end_date`;

    const result = await db.query(q, [body.task_id, taskStartDate, taskEndDate]);
    const [d] = result.rows;

    socket.emit(SocketEvents.GANNT_DRAG_CHANGE.toString(), {
      task_id: body.task_id,
      task_width: body.task_width,
      task_offset: body.task_offset,
      start_date: d.start_date ? momentTime.utc(d.start_date).format('YYYY-MM-DD') : null,
      end_date: d.end_date ? momentTime.utc(d.end_date).format('YYYY-MM-DD') : null,
      group_id: body.group_id
    });

    notifyProjectUpdates(socket, body.task_id);

    logStartDateChange({
      task_id: body.task_id,
      socket,
      new_value: d.start_date ? momentTime.utc(d.start_date).format('YYYY-MM-DD') : null,
      old_value: task_start_date_data.start_date ? momentTime.utc(task_start_date_data.start_date).format('YYYY-MM-DD') : null
    });

    logEndDateChange({
      task_id: body.task_id,
      socket,
      new_value: d.end_date ? momentTime.utc(d.end_date).format('YYYY-MM-DD') : null,
      old_value: task_end_date_data.end_date ? momentTime.utc(task_end_date_data.end_date).format('YYYY-MM-DD') : null
    });

  } catch (e) {
    log_error(e);
  }
}
