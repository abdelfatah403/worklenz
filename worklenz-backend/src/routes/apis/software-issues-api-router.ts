import express from "express";

import SoftwareIssuesController from "../../controllers/software-issues-controller";
import safeControllerFunction from "../../shared/safe-controller-function";
import { requireProjectPermission } from "../../middlewares/validators/require-project-permission";
import { verifyNonGuestProjectAccess } from "../../middlewares/verify-project-access";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";
import { guardTaskCreation } from "../../middlewares/task-edit-restrictions";

const softwareIssuesApiRouter = express.Router();

softwareIssuesApiRouter.get(
  "/",
  requireProjectPermission("tasks", { sources: ["query.project_id"] }),
  safeControllerFunction(SoftwareIssuesController.list)
);

softwareIssuesApiRouter.post(
  "/",
  requireProjectPermission("tasks", { sources: ["body.project_id"] }),
  // An issue is a task: creating one needs the same "Create tasks" grant as every other creation path.
  verifyNonGuestProjectAccess("body", "project_id", PROJECT_ROLE_PERMISSIONS.CREATE_TASKS),
  // Members keep the defaults (no assignee of their own), and nothing is created directly as Done.
  guardTaskCreation(),
  safeControllerFunction(SoftwareIssuesController.create)
);

softwareIssuesApiRouter.put(
  "/:taskId/type",
  requireProjectPermission("tasks", { sources: ["body.project_id"] }),
  safeControllerFunction(SoftwareIssuesController.updateType)
);

export default softwareIssuesApiRouter;
