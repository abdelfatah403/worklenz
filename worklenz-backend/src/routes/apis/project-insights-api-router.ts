import express from "express";

import ProjectInsightsController from "../../controllers/project-insights-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import requireProjectPermission from "../../middlewares/validators/require-project-permission";
import safeControllerFunction from "../../shared/safe-controller-function";
import verifyProjectAccess from "../../middlewares/verify-project-access";

const projectInsightsApiRouter = express.Router();

// Insights is limited to Owner/Admin, the project's assigned Team Lead and its Project Manager
// (the `insights` project permission), not to every project member. verifyProjectAccess runs first
// so the project is confirmed reachable before the permission is read.
const requireInsightsByParam = requireProjectPermission("insights", { sources: ["params.id"] });
const requireInsightsByBody = requireProjectPermission("insights", { sources: ["body.project_id"] });

projectInsightsApiRouter.get("/last-updated/:id/:limit/:offset", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getLastUpdatedtasks));
projectInsightsApiRouter.get("/last-updated/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getLastUpdatedtasks));
projectInsightsApiRouter.get("/logs/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getProjectLogs));
projectInsightsApiRouter.get("/status-overview/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getStatusOverview));
projectInsightsApiRouter.get("/priority-overview/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getPriorityOverview));
projectInsightsApiRouter.get("/deadline/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getProjectDeadlineStats));

projectInsightsApiRouter.get("/members/stats/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getMemberInsightsByProjectId));
projectInsightsApiRouter.post("/members/tasks", verifyProjectAccess('body', 'project_id'), requireInsightsByBody, safeControllerFunction(ProjectInsightsController.getTasksByProjectMember));

projectInsightsApiRouter.get("/overdue-tasks/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getOverdueTasks));
projectInsightsApiRouter.get("/early-tasks/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getTasksFinishedEarly));
projectInsightsApiRouter.get("/late-tasks/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getTasksFinishedLate));

projectInsightsApiRouter.get("/overlogged-tasks/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getOverloggedTasksByProject));

projectInsightsApiRouter.get("/:id", idParamValidator, verifyProjectAccess('params', 'id'), requireInsightsByParam, safeControllerFunction(ProjectInsightsController.getById));

export default projectInsightsApiRouter;
