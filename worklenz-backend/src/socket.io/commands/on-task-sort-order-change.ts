import {Server, Socket} from "socket.io";
import db from "../../config/db";
import {SocketEvents} from "../events";
import {getLoggedInUserIdFromSocket, log_error, notifyProjectUpdates} from "../util";
import TasksController from "../../controllers/tasks-controller";
import {logPhaseChange, logPriorityChange, logStatusChange} from "../../services/activity-logs/activity-logs.service";
import {GroupBy} from "../../controllers/tasks-controller-base";
import {UNMAPPED} from "../../shared/constants";
import TasksControllerV2 from "../../controllers/tasks-controller-v2";
import { verifyNonGuestProjectAccessSocket, logUnauthorizedSocketAccess } from "../authorization";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";
import { canUserEditTask, isAssigneeScopeEditRestrictedForTask } from "../../shared/assignee-task-scope";
import { ISocketSession } from "../../interfaces/socket-session";
import { IPassportSession } from "../../interfaces/passport-session";
import { withAutoStartDate } from "../../services/tasks/task-auto-start.service";
import { withStatusNotifications } from "../../services/tasks/task-reporters.service";
import {
  changesPriorityOrPhase,
  emitTaskChangeRejected,
  emitDoneBlocked,
  getDoneBlockers,
  pickDoneBlocker,
  isMemberFieldEditRestrictedForTasks,
  RESTRICTED_TASK_FIELDS,
  TASK_RESTRICTION_CODES,
} from "../../shared/task-edit-restrictions";

interface ChangeRequest {
  from_index: number; // from sort_order
  to_index: number; // to sort_order
  project_id: string;
  from_group: string;
  to_group: string;
  group_by: string;
  to_last_index: boolean;
  task: {
    id: string;
    project_id: string;
    status: string;
    priority: string;
  };
  team_id: string;
  // New simplified approach
  task_updates?: Array<{
    task_id: string;
    sort_order: number;
    status_id?: string;
    priority_id?: string;
    phase_id?: string;
  }>;
}

interface Config {
  from_index: number;
  to_index: number;
  task_id: string;
  from_group: string | null;
  to_group: string | null;
  project_id: string;
  group_by: string;
  to_last_index: boolean;
}

function notifyStatusChange(socket: Socket, config: Config) {
  const userId = getLoggedInUserIdFromSocket(socket);
  if (userId && config.to_group) {
    void TasksController.notifyStatusChange(userId, config.task_id, config.to_group);
  }
}

async function emitSortOrderChange(data: ChangeRequest, socket: Socket) {
  // Determine which sort column to use based on group_by
  let sortColumn = "sort_order";
  switch (data.group_by) {
    case "status":
      sortColumn = "status_sort_order";
      break;
    case "priority":
      sortColumn = "priority_sort_order";
      break;
    case "phase":
      sortColumn = "phase_sort_order";
      break;
    default:
      sortColumn = "sort_order";
  }

  const q = `
    SELECT id, sort_order, ${sortColumn} as current_sort_order, completed_at
    FROM tasks
    WHERE project_id = $1
    ORDER BY ${sortColumn};
  `;
  const tasks = await db.query(q, [data.project_id]);
  socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), tasks.rows);
}

function updateUnmappedStatus(config: Config) {
  if (config.to_group === UNMAPPED)
    config.to_group = null;
  if (config.from_group === UNMAPPED)
    config.from_group = null;
}

export async function on_task_sort_order_change(_io: Server, socket: Socket, data: ChangeRequest) {
  try {
    if (!(await verifyNonGuestProjectAccessSocket(socket, data.project_id, PROJECT_ROLE_PERMISSIONS.EDIT_TASKS))) {
      logUnauthorizedSocketAccess(socket, "TASK_SORT_ORDER_CHANGE", "project", data.project_id);
      return;
    }

    const userId = getLoggedInUserIdFromSocket(socket);
    if (data.task?.id && await isAssigneeScopeEditRestrictedForTask(userId, data.task.id)) {
      return;
    }

    // Dragging a task into another priority or phase group changes that field: not for Members.
    // Dragging into a "done" status group needs all subtasks done and the approval (task-edit-restrictions.ts).
    const movedTaskIds = [data.task?.id, ...(data.task_updates || []).map(update => update.task_id)];
    const changesGroup = (data.from_group ?? null) !== (data.to_group ?? null);
    if (data.group_by === GroupBy.PRIORITY || data.group_by === GroupBy.PHASE) {
      const changesField = changesGroup || await changesPriorityOrPhase(data.task_updates || []);
      if (changesField && await isMemberFieldEditRestrictedForTasks(userId, movedTaskIds)) {
        await emitTaskChangeRejected(
          socket,
          userId,
          TASK_RESTRICTION_CODES.FIELD_RESTRICTED,
          data.task?.id,
          data.group_by === GroupBy.PRIORITY ? RESTRICTED_TASK_FIELDS.PRIORITY : RESTRICTED_TASK_FIELDS.PHASE
        );
        await emitSortOrderChange(data, socket);
        return;
      }
    }
    if (data.group_by !== GroupBy.PRIORITY && data.group_by !== GroupBy.PHASE
      && await changesPriorityOrPhase(data.task_updates || [])
      && await isMemberFieldEditRestrictedForTasks(userId, movedTaskIds)) {
      await emitTaskChangeRejected(socket, userId, TASK_RESTRICTION_CODES.FIELD_RESTRICTED, data.task?.id, RESTRICTED_TASK_FIELDS.PRIORITY);
      await emitSortOrderChange(data, socket);
      return;
    }
    if ((data.group_by || GroupBy.STATUS) === GroupBy.STATUS) {
      const targets = new Map<string, string[]>();
      if (data.to_group && data.task?.id) targets.set(data.to_group, [data.task.id]);
      for (const update of data.task_updates || []) {
        if (!update.status_id) continue;
        targets.set(update.status_id, [...(targets.get(update.status_id) || []), update.task_id]);
      }
      for (const [statusId, taskIds] of targets) {
        const doneBlocker = pickDoneBlocker(await getDoneBlockers(taskIds, statusId));
        if (doneBlocker) {
          await emitDoneBlocked(socket, userId, doneBlocker);
          await emitSortOrderChange(data, socket);
          return;
        }
      }
    }

    // New simplified approach - use bulk updates if provided
    if (data.task_updates && data.task_updates.length > 0) {
      // Every task named in the bulk payload must be individually editable —
      // the array can carry task IDs beyond the single dragged task, so
      // checking only data.task.id above is not enough (TVR-13).
      const { session } = socket.request as ISocketSession;
      const sessionUser = session?.passport?.user as IPassportSession | undefined;
      for (const update of data.task_updates) {
        const mayEdit = await canUserEditTask(userId, update.task_id, sessionUser);
        if (!mayEdit) {
          logUnauthorizedSocketAccess(socket, "TASK_SORT_ORDER_CHANGE", "task", update.task_id);
          return;
        }
      }

      // Check dependencies for status changes
      if (data.group_by === GroupBy.STATUS && data.to_group) {
        const canContinue = await TasksControllerV2.checkForCompletedDependencies(data.task.id, data.to_group);
        if (!canContinue) {
          return socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), {
            completed_deps: canContinue
          });
        }
      }

      // Use the simple bulk update function with group_by parameter
      const q = `SELECT update_task_sort_orders_bulk($1, $2);`;
      // A drop on a "doing" status column can set the start date automatically (database trigger).
      // The status is saved here, so this is also where its assignees and reporters are told.
      const statusTaskIds =
        (data.group_by || GroupBy.STATUS) === GroupBy.STATUS ? data.task_updates.map(update => update.task_id) : [];
      await withStatusNotifications(
        statusTaskIds,
        userId,
        () => withAutoStartDate(
          statusTaskIds,
          userId,
          () => db.query(q, [JSON.stringify(data.task_updates), data.group_by || "status"]),
          socket
        ),
        { assignees: "tell" }
      );
      await emitSortOrderChange(data, socket);
      
      // Handle notifications and logging
      if (data.group_by === GroupBy.STATUS && data.to_group) {
        notifyStatusChange(socket, {
          task_id: data.task.id,
          to_group: data.to_group,
          from_group: data.from_group,
          from_index: data.from_index,
          to_index: data.to_index,
          project_id: data.project_id,
          group_by: data.group_by,
          to_last_index: data.to_last_index
        });
      }
    } else {
      // Fallback to old complex method
      const q = `SELECT handle_task_list_sort_order_change($1);`;

      const config: Config = {
        from_index: data.from_index,
        to_index: data.to_index,
        task_id: data.task.id,
        from_group: data.from_group,
        to_group: data.to_group,
        project_id: data.project_id,
        group_by: data.group_by,
        to_last_index: Boolean(data.to_last_index)
      };

      if ((config.group_by === GroupBy.STATUS) && config.to_group) {
        const canContinue = await TasksControllerV2.checkForCompletedDependencies(config.task_id, config?.to_group);
        if (!canContinue) {
          return socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), {
            completed_deps: canContinue
          });
        }

        notifyStatusChange(socket, config);
      }

      if (config.group_by === GroupBy.PHASE) {
        updateUnmappedStatus(config);
      }

      await withAutoStartDate(
        config.group_by === GroupBy.STATUS ? [config.task_id] : [],
        userId,
        () => db.query(q, [JSON.stringify(config)]),
        socket
      );
      await emitSortOrderChange(data, socket);
    }

    if (data.group_by === GroupBy.PHASE) {
      void logPhaseChange({
        task_id: data.task.id,
        socket,
        new_value: data.to_group,
        old_value: data.from_group
      });
    }

    if (data.group_by === GroupBy.STATUS) {
      void logStatusChange({
        task_id: data.task.id,
        socket,
        new_value: data.to_group,
        old_value: data.from_group
      });
    }

    if (data.group_by === GroupBy.PRIORITY) {
      void logPriorityChange({
        task_id: data.task.id,
        socket,
        new_value: data.to_group,
        old_value: data.from_group
      });
    }

    void notifyProjectUpdates(socket, data.task.id);
    return;
  } catch (error) {
    log_error(error);
  }

  socket.emit(SocketEvents.TASK_SORT_ORDER_CHANGE.toString(), []);
}
