import { NextFunction } from "express";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { buildAccessOverview } from "../services/access-overview.service";
import {
  AccessOverrideError,
  deleteOverride,
  getOverrideDetails,
  searchProjectTasks,
  searchTeamProjects,
  setOverride,
} from "../services/project-access-override.service";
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

/** Answers a validation / lookup failure of the access override service with its status. */
const sendOverrideError = (res: IWorkLenzResponse, error: unknown): IWorkLenzResponse => {
  if (error instanceof AccessOverrideError) {
    return res.status(error.status).send(new ServerResponse(false, null, error.message));
  }
  throw error;
};

type AdminUser = NonNullable<IWorkLenzRequest["user"]>;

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

  /** GET /admin-center/access-overview/members/:teamMemberId/projects/:projectId — access, override and grants. */
  @HandleExceptions()
  public static async getProjectAccess(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    try {
      const details = await getOverrideDetails(req.user as AdminUser, req.params.teamMemberId, req.params.projectId);
      return res.status(200).send(new ServerResponse(true, details));
    } catch (error) {
      return sendOverrideError(res, error);
    }
  }

  /**
   * PUT /admin-center/access-overview/members/:teamMemberId/projects/:projectId
   * { level: whole_project | phases | tasks | none, phase_ids?, task_ids? } — sets the override.
   * Also used for "+ Add project" (a project the person has no access to yet).
   */
  @HandleExceptions()
  public static async setProjectAccess(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    try {
      const details = await setOverride(req.user as AdminUser, req.params.teamMemberId, req.params.projectId, req.body);
      return res.status(200).send(new ServerResponse(true, details));
    } catch (error) {
      return sendOverrideError(res, error);
    }
  }

  /** DELETE /admin-center/access-overview/members/:teamMemberId/projects/:projectId — back to Automatic. */
  @HandleExceptions()
  public static async resetProjectAccess(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    try {
      const details = await deleteOverride(req.user as AdminUser, req.params.teamMemberId, req.params.projectId);
      return res.status(200).send(new ServerResponse(true, details));
    } catch (error) {
      return sendOverrideError(res, error);
    }
  }

  /** GET /admin-center/access-overview/projects/:projectId/tasks?search=&page=&size= — task picker. */
  @HandleExceptions()
  public static async searchTasks(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    try {
      const result = await searchProjectTasks(req.user as AdminUser, req.params.projectId, req.query);
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return sendOverrideError(res, error);
    }
  }

  /** GET /admin-center/access-overview/projects?search= — project picker for "+ Add project". */
  @HandleExceptions()
  public static async searchProjects(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const projects = await searchTeamProjects(req.user as AdminUser, req.query);
    return res.status(200).send(new ServerResponse(true, projects));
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
