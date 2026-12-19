import { verifyNonGuestTaskAccessSocket } from "../authorization";
import {Server, Socket} from "socket.io";

import db from "../../config/db";
import {TASK_STATUS_COLOR_ALPHA, UNMAPPED} from "../../shared/constants";
import {SocketEvents} from "../events";
import {getLoggedInUserIdFromSocket, log_error, notifyProjectUpdates} from "../util";
import {getColor} from "../../shared/utils";
import { getTaskPhaseDetails, logPhaseChange } from "../../services/activity-logs/activity-logs.service";
import { isAssigneeScopeEditRestrictedForTask } from "../../shared/assignee-task-scope";
import { advanceBacklogIssuesToTodo } from "../../shared/software-sprint-utils";
import { withStatusNotifications } from "../../services/tasks/task-reporters.service";
import { RESTRICTED_TASK_FIELDS, rejectRestrictedFieldChangeSocket } from "../../shared/task-edit-restrictions";

// Phase assignees are NOT added to the tasks of their phase. A phase assignee stays responsible for the
// phase (visibility, completion guard, phase owner) but only becomes a task assignee when someone assigns
// them to that task.
export async function on_task_phase_change(_io: Server, socket: Socket, body?: any) {
  try {
    if (!body?.task_id) return;
    if (!(await verifyNonGuestTaskAccessSocket(socket, body.task_id))) return;

    // Members cannot change dates, assignees, labels, phase or priority (task-edit-restrictions.ts).
    if (await rejectRestrictedFieldChangeSocket(socket, getLoggedInUserIdFromSocket(socket), body.task_id, RESTRICTED_TASK_FIELDS.PHASE)) return;

    if (await isAssigneeScopeEditRestrictedForTask(getLoggedInUserIdFromSocket(socket), body.task_id)) {
      return;
    }

    const q2 = `SELECT handle_on_task_phase_change($1, $2) AS res;`;

    const phaseId = !body.phase_id || (body.phase_id === UNMAPPED) ? null : body.phase_id;

    const task_data = await getTaskPhaseDetails(body.task_id);
    const previousPhaseId = task_data.phase_id || null; // Get phase before change

    const result = await db.query(q2, [body.task_id, phaseId]);
    const [d] = result.rows;
    const changeResponse = d.res;

    // Bump task updated_at so "Updated X ago" reflects the phase change
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [body.task_id]);

    if (phaseId) {
      try {
        await withStatusNotifications(
          [body.task_id],
          getLoggedInUserIdFromSocket(socket),
          () => advanceBacklogIssuesToTodo([body.task_id])
        );
      } catch (advanceError) {
        log_error(advanceError);
      }
    }

    changeResponse.color_code = changeResponse.color_code
      ? changeResponse.color_code : getColor(changeResponse.name) + TASK_STATUS_COLOR_ALPHA;

    // Get phase name if not in changeResponse
    let phaseName: string | null = changeResponse.name || null;
    if (phaseId && !phaseName) {
      const phaseQuery = await db.query(
        `SELECT name FROM project_phases WHERE id = $1`,
        [phaseId]
      );
      if (phaseQuery.rows.length > 0) {
        phaseName = phaseQuery.rows[0].name;
      }
    }

    // Emit TASK_PHASE_CHANGE event for the parent task
    socket.emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
      id: body.phase_id,
      task_id: body.task_id,
      parent_task: body.parent_task,
      color_code: changeResponse.color_code,
      status_id: body.status_id,
      name: phaseName
    });

    // Emit TASK_PHASE_CHANGE for cascaded subtasks (bounded — large trees must not fan out unbounded emits)
    // cascaded_subtasks is an array of {task_id, phase_id, phase_name, phase_color}
    const MAX_CASCADED_PHASE_SOCKET_EMITS = 100;
    const cascadedSubtasks = Array.isArray(changeResponse.cascaded_subtasks)
      ? changeResponse.cascaded_subtasks
      : [];
    const cascadedToEmit = cascadedSubtasks.slice(0, MAX_CASCADED_PHASE_SOCKET_EMITS);
    for (const cascadedTask of cascadedToEmit) {
      socket.emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
        id: cascadedTask.phase_id,
        task_id: cascadedTask.task_id,
        parent_task: body.task_id,
        color_code: cascadedTask.phase_color || getColor(cascadedTask.phase_name) + TASK_STATUS_COLOR_ALPHA,
        status_id: body.status_id,
        name: cascadedTask.phase_name,
        is_cascaded: true
      });
    }
    if (cascadedSubtasks.length > MAX_CASCADED_PHASE_SOCKET_EMITS) {
      socket.emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
        id: body.phase_id,
        task_id: body.task_id,
        parent_task: body.parent_task,
        color_code: changeResponse.color_code,
        status_id: body.status_id,
        name: phaseName,
        is_cascaded: true,
        cascade_truncated: true,
        cascaded_count: cascadedSubtasks.length
      });
    }

    logPhaseChange({
      task_id: body.task_id,
      socket,
      new_value: phaseId ? phaseId : null,
      old_value: previousPhaseId
    });

    void notifyProjectUpdates(socket, body.task_id);
  } catch (error) {
    log_error(error);
  }
}
