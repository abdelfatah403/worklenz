import express from "express";

import GanttController from "../../controllers/gantt-controller";
import safeControllerFunction from "../../shared/safe-controller-function";
import verifyProjectAccess, { verifyNonGuestProjectAccess } from "../../middlewares/verify-project-access";
import verifyTaskAccess, { verifyNonGuestTaskAccess } from "../../middlewares/verify-task-access";
import verifyGuestViewAccess from "../../middlewares/verify-guest-view-access";
import { requireProjectPermission } from "../../middlewares/validators/require-project-permission";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";
import { roadmapExportRateLimiter } from "../../middlewares/roadmap-export-rate-limiter";
import { RESTRICTED_TASK_FIELDS } from "../../shared/task-edit-restrictions";
import { bodyTaskId, denyRestrictedTaskField, guardTaskCreation } from "../../middlewares/task-edit-restrictions";
import { verifyTaskCreationAccess } from "../../middlewares/verify-task-creation-access";

const ganttApiRouter = express.Router();

const requirePhases = requireProjectPermission("phases", {
  sources: ["body.project_id", "query.project_id", "query.current_project_id"],
});

ganttApiRouter.get("/project-phase-label", verifyProjectAccess('query', 'project_id', { allowPhaseOnly: true }), safeControllerFunction(GanttController.getPhaseLabel));

ganttApiRouter.get("/project-roadmap", verifyProjectAccess('query', 'project_id'), safeControllerFunction(GanttController.get));
ganttApiRouter.get("/project-phases/:id", verifyProjectAccess('params', 'id'), safeControllerFunction(GanttController.getPhasesByProject));

ganttApiRouter.get("/project-workload", verifyProjectAccess('query', 'project_id'), safeControllerFunction(GanttController.getWorkload));

// New roadmap Gantt APIs
ganttApiRouter.get("/roadmap-tasks", verifyProjectAccess('query', 'project_id', { allowPhaseOnly: true }), verifyGuestViewAccess('query', 'project_id', 'roadmap'), safeControllerFunction(GanttController.getRoadmapTasks));
ganttApiRouter.post("/export", roadmapExportRateLimiter, verifyProjectAccess('body', 'project_id'), verifyGuestViewAccess('body', 'project_id', 'roadmap'), safeControllerFunction(GanttController.exportRoadmap));
ganttApiRouter.get("/project-phases", verifyProjectAccess('query', 'project_id', { allowPhaseOnly: true }), verifyGuestViewAccess('query', 'project_id', 'roadmap'), safeControllerFunction(GanttController.getProjectPhases));
ganttApiRouter.post("/update-task-dates", verifyTaskAccess("body", "task_id"), verifyNonGuestTaskAccess('body', 'task_id'), denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.DATES, bodyTaskId()), safeControllerFunction(GanttController.updateTaskDates));
ganttApiRouter.post("/create-task", verifyTaskCreationAccess(), guardTaskCreation(), safeControllerFunction(GanttController.createTask));
ganttApiRouter.post("/create-phase", requirePhases, safeControllerFunction(GanttController.createPhase));
ganttApiRouter.put("/update-phase", requirePhases, safeControllerFunction(GanttController.updatePhase));
ganttApiRouter.post("/reorder-phases", requirePhases, safeControllerFunction(GanttController.reorderPhases));

export default ganttApiRouter;
