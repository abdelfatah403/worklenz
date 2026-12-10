import express from "express";

import TeamLeadAssignmentController from "../../controllers/team-lead-assignment-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import {
  requireProjectTeamLeadAssignAccess,
  requireTeamLeadAssignmentAdmin,
} from "../../middlewares/validators/team-lead-assignment-access-validator";
import safeControllerFunction from "../../shared/safe-controller-function";

const teamLeadAssignmentApiRouter = express.Router();

// Who reaches which project is an admin decision. Owners and admins can read or change every assignment.
// The one exception: a member granted can_assign_project_team_leads may use the two project routes, and
// only for a project they can access themselves.

// Team Leads of a project (a project can have several)
teamLeadAssignmentApiRouter.get("/project/:id", idParamValidator, requireProjectTeamLeadAssignAccess, safeControllerFunction(TeamLeadAssignmentController.getProjectTeamLeads));
teamLeadAssignmentApiRouter.put("/project/:id", idParamValidator, requireProjectTeamLeadAssignAccess, safeControllerFunction(TeamLeadAssignmentController.updateProjectTeamLeads));

// Projects of a Team Lead (a Team Lead can have several). :id is the team member id. Owner/admin only.
teamLeadAssignmentApiRouter.get("/member/:id", requireTeamLeadAssignmentAdmin, idParamValidator, safeControllerFunction(TeamLeadAssignmentController.getTeamLeadProjects));
teamLeadAssignmentApiRouter.put("/member/:id", requireTeamLeadAssignmentAdmin, idParamValidator, safeControllerFunction(TeamLeadAssignmentController.updateTeamLeadProjects));

export default teamLeadAssignmentApiRouter;
