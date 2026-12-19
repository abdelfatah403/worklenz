import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import db from "../config/db";
import {
  addTaskReporter,
  getReporterCandidates,
  getTaskReporters,
  notifyReporterAdded,
  removeTaskReporter,
} from "../services/tasks/task-reporters.service";
import { emitToTaskVisibleProjectMembers } from "../shared/assignee-task-scope";
import { IO } from "../shared/io";
import { log_error } from "../shared/utils";
import { isTaskCreationRestrictedForTask } from "../shared/task-creation-restriction";
import { isValidUuid } from "../shared/validation-helpers";
import { SocketEvents } from "../socket.io/events";
import WorklenzControllerBase from "./worklenz-controller-base";

/** The people who follow a task (task_reporters). tasks.reporter_id is its creator. */
export default class TaskReportersController extends WorklenzControllerBase {
  /** GET /api/v1/tasks/:id/reporters: the reporters and the project members who can be picked. */
  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const [reporters, candidates] = await Promise.all([
      getTaskReporters(req.params.id),
      getReporterCandidates(req.params.id),
    ]);
    return res.status(200).send(new ServerResponse(true, { reporters, candidates }));
  }

  /** PUT /api/v1/tasks/:id/reporters/:teamMemberId: add a project member as a reporter. */
  @HandleExceptions()
  public static async add(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { id, teamMemberId } = req.params;
    const userId = req.user?.id as string;
    if (!isValidUuid(teamMemberId)) return res.status(400).send(new ServerResponse(false, null, "Invalid member"));

    // Same rule as assigning people (on-quick-assign-or-remove.ts).
    if (await isTaskCreationRestrictedForTask(userId, id)) {
      return res.status(403).send(
        new ServerResponse(false, null, "Adding reporters is restricted to Admins, Team Leads, and Project Managers only.")
      );
    }

    const { allowed, added } = await addTaskReporter(id, teamMemberId, userId);
    if (!allowed) {
      return res.status(400).send(new ServerResponse(false, null, "Only members of this project can be reporters"));
    }
    if (added) void notifyReporterAdded(id, teamMemberId, userId);
    return TaskReportersController.finish(req, res, added);
  }

  /** DELETE /api/v1/tasks/:id/reporters/:teamMemberId */
  @HandleExceptions()
  public static async remove(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { id, teamMemberId } = req.params;
    if (!isValidUuid(teamMemberId)) return res.status(400).send(new ServerResponse(false, null, "Invalid member"));
    return TaskReportersController.finish(req, res, await removeTaskReporter(id, teamMemberId));
  }

  /** Sends back the new list, and to everyone else who has the project open and sees the task. */
  private static async finish(req: IWorkLenzRequest, res: IWorkLenzResponse, changed: boolean) {
    const taskId = req.params.id;
    const reporters = await getTaskReporters(taskId);
    if (changed) void TaskReportersController.broadcast(taskId, reporters, req.user?.socket_id);
    return res.status(200).send(new ServerResponse(true, reporters));
  }

  private static async broadcast(taskId: string, reporters: unknown, socketId?: string | null): Promise<void> {
    try {
      const io = IO.getInstance();
      if (!io) return;
      const result = await db.query("SELECT project_id FROM tasks WHERE id = $1::UUID", [taskId]);
      const projectId = result.rows[0]?.project_id as string | undefined;
      if (!projectId) return;
      await emitToTaskVisibleProjectMembers(
        io,
        projectId,
        taskId,
        SocketEvents.TASK_REPORTERS_CHANGE.toString(),
        { task_id: taskId, reporters },
        socketId ? { excludeSocketId: socketId } : undefined
      );
    } catch (error) {
      log_error(error);
    }
  }
}
