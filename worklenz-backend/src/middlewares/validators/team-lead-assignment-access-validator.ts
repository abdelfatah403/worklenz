import { NextFunction } from "express";

import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../../interfaces/worklenz-response";
import { ServerResponse } from "../../models/server-response";
import { getProjectAccessForRequest } from "../../shared/project-access";
import { hasTeamAdminPrivileges } from "../../shared/team-permissions";
import { userCanAssignProjectTeamLeads } from "../../shared/team-lead-assign-access";

const NOT_ALLOWED = "You are not authorized to perform this action";

const deny = (res: IWorkLenzResponse, status: number, message: string): IWorkLenzResponse =>
  res.status(status).send(new ServerResponse(false, null, message));

/** Owner/Admin only: the per-member exception flag does not open these routes. */
export const requireTeamLeadAssignmentAdmin = (
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
): IWorkLenzResponse | void => {
  if (!req.user) return deny(res, 401, "Unauthorized");
  if (hasTeamAdminPrivileges(req.user)) return next();
  return deny(res, 403, NOT_ALLOWED);
};

/**
 * Team Leads of one project (`:id` is the project id). Owner/Admin pass. A member holding
 * can_assign_project_team_leads passes only for a project they can access themselves (an active,
 * non-guest project member of the current team with the "View project" permission).
 */
export const requireProjectTeamLeadAssignAccess = async (
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
): Promise<IWorkLenzResponse | void> => {
  if (!req.user) return deny(res, 401, "Unauthorized");
  if (hasTeamAdminPrivileges(req.user)) return next();
  if (req.user.is_guest || !userCanAssignProjectTeamLeads(req.user)) {
    return deny(res, 403, NOT_ALLOWED);
  }

  try {
    const access = await getProjectAccessForRequest(req, req.params.id);
    if (!access.isProjectMember || access.isGuest) {
      return deny(res, 403, "You do not have permission to access this project");
    }
    return next();
  } catch (error) {
    return next(error);
  }
};
