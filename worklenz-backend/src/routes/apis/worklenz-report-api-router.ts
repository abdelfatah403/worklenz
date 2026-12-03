import express from "express";

import WorklenzReportController from "../../controllers/worklenz-report-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import { ownerOrAdminWriteValidator } from "../../middlewares/validators/organization-permission-validator";
import safeControllerFunction from "../../shared/safe-controller-function";

const worklenzReportApiRouter = express.Router();

// Restrict all Worklenz Report endpoints to team Owners and Admins only
worklenzReportApiRouter.use(ownerOrAdminWriteValidator);

// Get all teams in Worklenz with all members inside each team
worklenzReportApiRouter.get(
  "/teams",
  safeControllerFunction(WorklenzReportController.getTeamsWithMembers)
);

// Export all employees with their database IDs to Excel (Owner/Admin only)
worklenzReportApiRouter.get(
  "/export-employees",
  safeControllerFunction(WorklenzReportController.exportEmployeesExcel)
);

// Get complete report for a specific employee (tasks, time logs, projects, summary)
worklenzReportApiRouter.get(
  "/members/:teamMemberId",
  (req, res, next) => {
    req.params.id = req.params.teamMemberId;
    return idParamValidator(req, res, next);
  },
  safeControllerFunction(WorklenzReportController.getMemberDetail)
);

export default worklenzReportApiRouter;
