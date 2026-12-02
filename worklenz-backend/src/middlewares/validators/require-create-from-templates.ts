import { NextFunction } from "express";

import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../../interfaces/worklenz-response";
import { ServerResponse } from "../../models/server-response";
import {
  hasOrganizationPermission,
  ORGANIZATION_PERMISSIONS,
} from "../../shared/organization-permissions";
import { hasTeamAdminPrivileges } from "../../shared/team-permissions";
import { enrichSessionWithTemplateCreateAccess } from "../../shared/template-create-access";

/**
 * Gate create-from-template routes using the Create projects organization permission
 * (granted by default to Owner, Admin, and Team Lead).
 */
const requireCreateFromTemplates = async (
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
): Promise<void> => {
  if (!req.user) {
    res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    return;
  }

  try {
    // Keep the legacy session flag in sync without granting member access.
    if (!hasTeamAdminPrivileges(req.user)) {
      await enrichSessionWithTemplateCreateAccess(req.user);
    }

    if (
      !(await hasOrganizationPermission(
        req.user,
        ORGANIZATION_PERMISSIONS.CREATE_PROJECTS
      ))
    ) {
      res
        .status(403)
        .send(
          new ServerResponse(
            false,
            null,
            "You do not have permission to create projects from templates."
          )
        );
      return;
    }

    next();
  } catch (error) {
    next(error);
  }
};

export default requireCreateFromTemplates;
