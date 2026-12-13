import express from "express";

import WorklenzReportController from "../../controllers/worklenz-report-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import { ownerOrAdminWriteValidator } from "../../middlewares/validators/organization-permission-validator";
import { worklenzReportApiKeyAuth } from "../../middlewares/worklenz-report-api-key-middleware";
import safeControllerFunction from "../../shared/safe-controller-function";

const registerReportRoutes = (router: express.Router): express.Router => {
  // Get all teams in Worklenz with all members inside each team
  router.get("/teams", safeControllerFunction(WorklenzReportController.getTeamsWithMembers));

  // Export all employees with their database IDs to Excel
  router.get("/export-employees", safeControllerFunction(WorklenzReportController.exportEmployeesExcel));

  // Late tasks per employee for a period: completed late (with the list) and overdue still open
  router.get("/late-tasks", safeControllerFunction(WorklenzReportController.getLateTasks));

  // Get complete report for a specific employee (tasks, time logs, projects, summary)
  router.get(
    "/members/:teamMemberId",
    (req, res, next) => {
      req.params.id = req.params.teamMemberId;
      return idParamValidator(req, res, next);
    },
    safeControllerFunction(WorklenzReportController.getMemberDetail)
  );

  return router;
};

// Logged-in app access (mounted under /api/v1): restricted to team Owners and Admins only
const worklenzReportApiRouter = express.Router();
worklenzReportApiRouter.use(ownerOrAdminWriteValidator);
registerReportRoutes(worklenzReportApiRouter);

// Server-to-server access for the external HR system (mounted outside /api/v1, no session):
// authenticated with the `x-api-key` header instead.
export const worklenzReportExternalApiRouter = express.Router();
worklenzReportExternalApiRouter.use(worklenzReportApiKeyAuth);
registerReportRoutes(worklenzReportExternalApiRouter);

export default worklenzReportApiRouter;
