import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import {
  isTrashItemType,
  ITrashActionResult,
  listTrash,
  purgeAll,
  purgeItem,
  restoreItem,
  TRASH_RETENTION_DAYS,
} from "../services/trash-service";

const ACTION_MESSAGES: Record<string, string> = {
  not_found: "Item not found in the trash",
  NAME_TAKEN: "An active item with the same name already exists. Rename it first, then restore.",
  PROJECT_IN_TRASH: "Restore the project first.",
  PARENT_IN_TRASH: "Restore the parent task first.",
  IN_USE: "This item is still used by other data and cannot be deleted permanently.",
};

/** Maps a service outcome to an HTTP response. `code` lets the client show a translated message. */
function respondWithOutcome(res: IWorkLenzResponse, result: ITrashActionResult, data: unknown): IWorkLenzResponse {
  if (result.outcome === "ok") return res.status(200).send(new ServerResponse(true, data));
  if (result.outcome === "not_found") {
    return res.status(404).send(new ServerResponse(false, { code: "NOT_FOUND" }, ACTION_MESSAGES.not_found));
  }
  const code = result.code || "CONFLICT";
  return res.status(409).send(new ServerResponse(false, { code }, ACTION_MESSAGES[code] || "Action not allowed"));
}

/** Owner/admin only (enforced by the router). Everything is scoped to the caller's team. */
export default class TrashController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const type = isTrashItemType(req.query.type) ? req.query.type : null;
    const data = await listTrash({
      teamId: req.user?.team_id as string,
      type,
      search: typeof req.query.search === "string" ? req.query.search : "",
      page: Number(req.query.page) || 1,
      size: Number(req.query.size) || 20,
    });
    return res.status(200).send(new ServerResponse(true, { ...data, retention_days: TRASH_RETENTION_DAYS }));
  }

  @HandleExceptions()
  public static async restore(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { type, id } = req.params;
    if (!isTrashItemType(type)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid item type"));
    }
    const result = await restoreItem(type, id, req.user?.team_id as string);
    return respondWithOutcome(res, result, { type, id });
  }

  @HandleExceptions()
  public static async purge(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { type, id } = req.params;
    if (!isTrashItemType(type)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid item type"));
    }
    const result = await purgeItem(type, id, req.user?.team_id as string);
    return respondWithOutcome(res, result, { type, id });
  }

  @HandleExceptions()
  public static async empty(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const summary = await purgeAll(req.user?.team_id as string);
    return res.status(200).send(new ServerResponse(true, summary));
  }
}
