import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import { LinkPreviewService } from "../services/link-preview/link-preview.service";
import WorklenzControllerBase from "./worklenz-controller-base";

export default class LinkPreviewsController extends WorklenzControllerBase {
  /** GET /link-previews?url= : title, text and picture of a page; null when it has none. */
  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return res.status(200).send(new ServerResponse(true, await LinkPreviewService.get(req.query.url)));
  }
}
