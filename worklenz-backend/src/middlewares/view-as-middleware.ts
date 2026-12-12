import { NextFunction, Request, Response } from "express";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IPassportSession } from "../interfaces/passport-session";
import { ServerResponse } from "../models/server-response";
import { pathWithoutQuery } from "../shared/path-without-query";
import { log_error } from "../shared/utils";
import { runInViewAsContext } from "../shared/view-as-context";
import { endViewAsSession } from "../services/view-as.service";
import {
  IViewAsSessionState,
  loadViewAsTarget,
  toViewAsSessionInfo,
  VIEW_AS_CODES,
  VIEW_AS_ENDED_MESSAGE,
  VIEW_AS_EXIT_PATH,
  VIEW_AS_READ_ONLY_MESSAGE,
  VIEW_AS_WRITE_METHODS,
} from "../shared/view-as";

/** The one write allowed while viewing as someone: leaving View as. */
export const isViewAsExitRequest = (req: Request): boolean =>
  req.method === "POST" && pathWithoutQuery(req.originalUrl || req.url || "") === VIEW_AS_EXIT_PATH;

const sendViewAsError = (res: Response, code: string, message: string): Response =>
  res.status(403).send({ ...new ServerResponse(false, { code }, message), code });

/**
 * "View as" (shared/view-as.ts). Runs for /api/* and /secure/verify, after the session, passport
 * and CSRF middlewares. When the admin's session holds a View as state it, on EVERY request:
 *
 * 1. lets the exit request through untouched (as the admin);
 * 2. re-verifies that the real user is still an Owner/Admin of the team the state was started in
 *    and that the target is still an active member of it; otherwise ends View as (403 VIEW_AS_ENDED
 *    for API calls, or the admin's own session for /secure/verify);
 * 3. rejects writes with 403 VIEW_AS_READ_ONLY;
 * 4. replaces `req.user` with the target's session for this request only (`req.viewAsActor` keeps
 *    the admin) and runs the rest of the request with a read-only database.
 */
export default async function viewAsMiddleware(
  req: IWorkLenzRequest,
  res: Response,
  next: NextFunction
): Promise<void | Response> {
  const state: IViewAsSessionState | undefined = req.session?.viewAs;
  if (!state) return next();

  const actor: IPassportSession | undefined = req.user;
  if (!actor?.id) return next();

  if (isViewAsExitRequest(req)) {
    req.viewAsActor = actor;
    return next();
  }

  let target: IPassportSession | null = null;
  try {
    if (state.actorUserId === actor.id && state.teamId === actor.team_id) {
      target = await loadViewAsTarget(actor, state.teamMemberId);
    }
  } catch (error) {
    log_error(error);
    target = null;
  }

  if (!target) {
    endViewAsSession(req, actor, state, "target or actor no longer eligible");
    const isApiRequest = pathWithoutQuery(req.originalUrl || "").startsWith("/api/");
    if (isApiRequest) return sendViewAsError(res, VIEW_AS_CODES.ENDED, VIEW_AS_ENDED_MESSAGE);
    return next();
  }

  if (VIEW_AS_WRITE_METHODS.has(req.method)) {
    return sendViewAsError(res, VIEW_AS_CODES.READ_ONLY, VIEW_AS_READ_ONLY_MESSAGE);
  }

  target.view_as = toViewAsSessionInfo(actor, target, state);
  req.user = target;
  req.viewAsActor = actor;
  // A cache filled for the admin must never be reused for the target.
  req.projectAccessCache = undefined;

  return runInViewAsContext(
    {
      actorUserId: actor.id,
      targetUserId: target.id as string,
      targetTeamMemberId: state.teamMemberId,
    },
    () => next()
  );
}
