import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import {
  parseCopyProjectPayload,
  parsePastePhasePayload,
  parsePasteTasksPayload,
} from "../shared/clipboard-utils";
import { IO } from "../shared/io";
import { isValidUuid } from "../shared/validation-helpers";
import { SocketEvents } from "../socket.io/events";
import ProjectCopyService from "../services/project-copy.service";
import TaskClipboardService, { IClipboardServiceResponse } from "../services/task-clipboard.service";
import { withStatusNotifications } from "../services/tasks/task-reporters.service";
import TaskUndoService, { parseRestoreValuesPayload, parseTaskIds } from "../services/task-undo.service";
import TasksControllerV2 from "./tasks-controller-v2";

/** Copy / cut / paste of tasks, phases and projects, and the undo of bulk task actions. */
export default class ClipboardController extends WorklenzControllerBase {
  /** Open clients of the touched projects refresh, as after any bulk action. */
  private static finish(req: IWorkLenzRequest, res: IWorkLenzResponse, result: IClipboardServiceResponse): IWorkLenzResponse {
    if (result.status === 200 && result.refreshProjectIds?.length) {
      const event = SocketEvents.PROJECT_UPDATES_AVAILABLE.toString();
      const socketId = req.user?.socket_id;
      for (const projectId of result.refreshProjectIds) {
        IO.emitToProjectRoom(projectId, event, undefined, socketId ? { excludeSocketId: socketId } : undefined);
        void TasksControllerV2.refreshProjectTaskProgressValues(projectId);
      }
    }
    return res.status(result.status).send(result.response);
  }

  private static invalid(res: IWorkLenzResponse, message: string): IWorkLenzResponse {
    return res.status(400).send(new ServerResponse(false, null, message));
  }

  @HandleExceptions()
  public static async pasteTasks(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const parsed = parsePasteTasksPayload(req.body);
    if (!parsed.ok) return ClipboardController.invalid(res, parsed.message);
    // Cut and paste can move the tasks to another status column.
    const movedIds = parsed.value.mode === "cut" ? parsed.value.task_ids : [];
    return ClipboardController.finish(req, res, await withStatusNotifications(
      movedIds,
      req.user?.id,
      () => TaskClipboardService.pasteTasks(parsed.value, req.user)
    ));
  }

  @HandleExceptions()
  public static async pastePhase(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const parsed = parsePastePhasePayload(req.body);
    if (!parsed.ok) return ClipboardController.invalid(res, parsed.message);
    return ClipboardController.finish(req, res, await TaskClipboardService.pastePhase(parsed.value, req.user));
  }

  @HandleExceptions()
  public static async undoPaste(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const token = req.body?.token;
    if (typeof token !== "string" || !isValidUuid(token)) return ClipboardController.invalid(res, "token is required");
    return ClipboardController.finish(req, res, await TaskClipboardService.undoPaste(token, req.user));
  }

  @HandleExceptions()
  public static async undoBulkDelete(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const parsed = parseTaskIds(req.body);
    if (!parsed.ok) return ClipboardController.invalid(res, parsed.message);
    return ClipboardController.finish(req, res, await TaskUndoService.restoreDeletedTasks(parsed.value, req.user));
  }

  @HandleExceptions()
  public static async snapshotValues(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const parsed = parseTaskIds(req.body);
    if (!parsed.ok) return ClipboardController.invalid(res, parsed.message);
    return ClipboardController.finish(req, res, await TaskUndoService.snapshotValues(parsed.value, req.user));
  }

  @HandleExceptions()
  public static async restoreValues(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const parsed = parseRestoreValuesPayload(req.body);
    if (!parsed.ok) return ClipboardController.invalid(res, parsed.message);
    return ClipboardController.finish(req, res, await withStatusNotifications(
      parsed.value.tasks.map(task => task.id),
      req.user?.id,
      () => TaskUndoService.restoreValues(parsed.value, req.user)
    ));
  }

  @HandleExceptions()
  public static async copyProject(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const parsed = parseCopyProjectPayload(req.body);
    if (!parsed.ok) return ClipboardController.invalid(res, parsed.message);
    return ClipboardController.finish(req, res, await ProjectCopyService.copyProject(req.params.id, parsed.value, req.user));
  }

  @HandleExceptions()
  public static async moveProjectToCategory(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const categoryId = req.body?.category_id ?? null;
    if (categoryId !== null && (typeof categoryId !== "string" || !isValidUuid(categoryId))) {
      return ClipboardController.invalid(res, "category_id is invalid");
    }
    return ClipboardController.finish(req, res, await ProjectCopyService.moveToCategory(req.params.id, categoryId, req.user));
  }
}
