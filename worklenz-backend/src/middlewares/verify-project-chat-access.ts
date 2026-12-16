import { NextFunction } from "express";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { log_error } from "../shared/utils";
import { isManagingTeamLeadOfProject } from "../shared/project-chat-access";
import verifyProjectAccess from "./verify-project-access";

/**
 * verifyProjectAccess for the project chat endpoints. It lets in exactly who verifyProjectAccess lets in,
 * plus the Team Leads who manage a project member (they take part in the chat without being members of
 * the project, see shared/project-chat-access.ts). Owners and Admins already pass verifyProjectAccess.
 *
 * Usage: verifyProjectChatAccess('params', 'id') / verifyProjectChatAccess('body', 'project_id')
 */
export default function verifyProjectChatAccess(
  location: "params" | "body" | "query" = "params",
  fieldName = "id"
) {
  const verifyProject = verifyProjectAccess(location, fieldName);

  return async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    const projectId = req[location]?.[fieldName];

    if (projectId && !req.user?.owner && !req.user?.is_admin) {
      try {
        if (await isManagingTeamLeadOfProject(req.user?.id, req.user?.team_id, projectId)) {
          return next();
        }
      } catch (error) {
        // Fall through to the regular check; a failure here must not widen or block access by itself.
        log_error(error);
      }
    }

    return verifyProject(req, res, next);
  };
}
