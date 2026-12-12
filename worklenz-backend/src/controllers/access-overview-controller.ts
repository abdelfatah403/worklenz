import { NextFunction } from "express";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { buildAccessOverview } from "../services/access-overview.service";
import { endViewAsSession, startViewAsSession } from "../services/view-as.service";
import { canUseViewAs, isUuid, loadViewAsTarget, toViewAsSessionInfo } from "../shared/view-as";

const FORBIDDEN_MESSAGE = "Only an Owner or Admin can use the Access Overview";

/**
 * Owner/Admin only (403 for anyone else, including an admin who is viewing as a member, since
 * `req.user` is the member then). Used by every Access Overview / View as start route.
 */
export const accessOverviewAdminValidator = (
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
): IWorkLenzResponse | void => {
  if (req.viewAsActor || !canUseViewAs(req.user)) {
    return res.status(403).send(new ServerResponse(false, null, FORBIDDEN_MESSAGE));
  }
  return next();
};

/**
 * Admin Center > Access Overview and "View as" (read-only impersonation).
 * See services/access-overview.service.ts and shared/view-as.ts.
 */
export default class AccessOverviewController extends WorklenzControllerBase {
  /** GET /admin-center/access-overview — computed live from the database on every call. */
  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const overview = await buildAccessOverview(req.user as NonNullable<IWorkLenzRequest["user"]>);
    return res.status(200).send(new ServerResponse(true, overview));
  }

  /** POST /admin-center/view-as/start { team_member_id } */
  @HandleExceptions()
  public static async start(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const actor = req.user as NonNullable<IWorkLenzRequest["user"]>;
    const teamMemberId = (req.body as { team_member_id?: unknown } | undefined)?.team_member_id;
    if (!isUuid(teamMemberId)) {
      return res.status(400).send(new ServerResponse(false, null, "A valid team_member_id is required"));
    }

    const target = await loadViewAsTarget(actor, teamMemberId);
    if (!target) {
      return res
        .status(403)
        .send(new ServerResponse(false, null, "You can only view as an active member of your current team"));
    }

    const state = startViewAsSession(req, actor, target, teamMemberId);
    return res.status(200).send(new ServerResponse(true, toViewAsSessionInfo(actor, target, state)));
  }

  /**
   * POST /admin-center/view-as/stop — the only write allowed while viewing as someone. Always runs
   * as the real user (the view-as middleware lets it through untouched) and is idempotent.
   */
  @HandleExceptions()
  public static async stop(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const state = req.session?.viewAs;
    const actor = req.viewAsActor || req.user;
    let targetLabel: string | null = null;
    if (state && actor) {
      const target = await loadViewAsTarget(actor, state.teamMemberId).catch(() => null);
      targetLabel = target?.name || target?.email || null;
    }
    endViewAsSession(req, actor, state, "exited", targetLabel);
    return res.status(200).send(new ServerResponse(true, { active: false }));
  }
}
