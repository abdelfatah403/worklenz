import express from "express";

import TeamLeadAssignmentController from "../../controllers/team-lead-assignment-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import teamOwnerOrAdminValidator from "../../middlewares/validators/team-owner-or-admin-validator";
import safeControllerFunction from "../../shared/safe-controller-function";

const teamLeadAssignmentApiRouter = express.Router();

// Who reaches which project is an admin decision, so only owners and admins can read or change assignments.
teamLeadAssignmentApiRouter.use(teamOwnerOrAdminValidator);

// Team Leads of a project (a project can have several)
teamLeadAssignmentApiRouter.get("/project/:id", idParamValidator, safeControllerFunction(TeamLeadAssignmentController.getProjectTeamLeads));
teamLeadAssignmentApiRouter.put("/project/:id", idParamValidator, safeControllerFunction(TeamLeadAssignmentController.updateProjectTeamLeads));

// Projects of a Team Lead (a Team Lead can have several). :id is the team member id.
teamLeadAssignmentApiRouter.get("/member/:id", idParamValidator, safeControllerFunction(TeamLeadAssignmentController.getTeamLeadProjects));
teamLeadAssignmentApiRouter.put("/member/:id", idParamValidator, safeControllerFunction(TeamLeadAssignmentController.updateTeamLeadProjects));

export default teamLeadAssignmentApiRouter;
