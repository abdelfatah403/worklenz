import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import {
  getTaskApproval,
  setTaskApproval,
  TASK_APPROVAL_ERRORS,
} from "../services/tasks/task-approval.service";
import { sendRestrictionResponse, TASK_RESTRICTION_CODES } from "../shared/task-edit-restrictions";
import WorklenzControllerBase from "./worklenz-controller-base";

export default class TaskApprovalController extends WorklenzControllerBase {
  /** GET /api/v1/tasks/:id/approval: the approval and what the current user may do with it. */
  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const approval = await getTaskApproval(req.user?.id as string, req.params.id);
    if (!approval) return res.status(404).send(new ServerResponse(false, null, "Task not found"));
    return res.status(200).send(new ServerResponse(true, approval));
  }

  /**
   * PUT /api/v1/tasks/:id/approval
   * Body: { state?, mark_done?, status_id? }. With mark_done the task is approved and moved to a done
   * status in one step ("Approve and mark done").
   */
  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    const result = await setTaskApproval({
      userId,
      taskId: req.params.id,
      state: req.body?.state,
      markDone: req.body?.mark_done === true,
      statusId: typeof req.body?.status_id === "string" ? req.body.status_id : null,
      socketId: req.user?.socket_id || null,
    });

    if (result.error === TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN) {
      return sendRestrictionResponse(res, userId, TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN);
    }
    if (result.error === TASK_RESTRICTION_CODES.SUBTASKS_OPEN) {
      const counts = { open: result.open_subtasks ?? 0, total: result.total_subtasks ?? 0 };
      return sendRestrictionResponse(
        res,
        userId,
        TASK_RESTRICTION_CODES.SUBTASKS_OPEN,
        { open_subtasks: counts.open, total_subtasks: counts.total },
        counts
      );
    }
    if (result.error === TASK_APPROVAL_ERRORS.NOT_FOUND) {
      return res.status(404).send(new ServerResponse(false, { code: result.error }, "Task not found"));
    }
    if (result.error) {
      return res.status(400).send(new ServerResponse(false, { code: result.error }, "Invalid approval request"));
    }

    return res.status(200).send(new ServerResponse(true, result));
  }
}
