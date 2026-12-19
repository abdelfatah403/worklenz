import verifyMoveProjectWorkspace from "../../middlewares/verify-move-project-workspace";
import ClipboardController from "../../controllers/clipboard-controller";
import moveTaskProjectValidator from "../../middlewares/validators/move-task-project-validator";
import express, {Request, Response} from "express";

import TasksController from "../../controllers/tasks-controller";

import ganttTasksQueryParamsValidator from "../../middlewares/validators/gantt-tasks-query-params-validator";
import ganttTasksRangeParamsValidator from "../../middlewares/validators/gantt-tasks-range-params-validator";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import kanbanStatusUpdateValidator from "../../middlewares/validators/kanban-status-update-validator";
import tasksBodyValidator from "../../middlewares/validators/tasks-body-validator";
import quickTaskBodyValidator from "../../middlewares/validators/quick-task-validator";
import bulkTasksStatusValidator from "../../middlewares/validators/bulk-tasks-status-validator";
import bulkTasksPriorityValidator from "../../middlewares/validators/bulk-tasks-priority-validators";
import bulkTasksPhaseValidator from "../../middlewares/validators/bulk-tasks-phase-validators";
import bulkTasksValidator from "../../middlewares/validators/bulk-tasks-validator";
import bulkTasksDueDateValidator, {bulkTasksStartDateValidator} from "../../middlewares/validators/bulk-tasks-due-date-validator";
import mapTasksToBulkUpdate from "../../middlewares/map-tasks-to-bulk-update";
import homeTaskBodyValidator from "../../middlewares/validators/home-task-body-validator";
import TaskListColumnsController from "../../controllers/task-list-columns-controller";
import safeControllerFunction from "../../shared/safe-controller-function";
import taskCreateBodyValidator from "../../middlewares/validators/task-create-body--validator";
import verifyTaskAccess, {verifyBulkTaskAccessMiddleware, verifyNonGuestTaskAccess, verifyTaskRolePermission} from "../../middlewares/verify-task-access";
import TasksControllerV2 from "../../controllers/tasks-controller-v2";
import verifyProjectAccess, {verifyNonGuestProjectAccess} from "../../middlewares/verify-project-access";
import verifyGuestViewAccess from "../../middlewares/verify-guest-view-access";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";
import { RESTRICTED_TASK_FIELDS } from "../../shared/task-edit-restrictions";
import {
  bulkTaskIds,
  denyAssigneesOutsideOwnTeam,
  bulkMemberIds,
  denyRestrictedTaskField,
  denyBlockedCompletion,
  guardTaskCreation,
  guardTaskGroupChange,
  guardTaskUpdate,
  paramTaskId,
} from "../../middlewares/task-edit-restrictions";
import TaskApprovalController from "../../controllers/task-approval-controller";
import TaskReportersController from "../../controllers/task-reporters-controller";
import { verifyTaskCreationAccess } from "../../middlewares/verify-task-creation-access";

const tasksApiRouter = express.Router();

// split the controller between the counts query and the original data query
function getList(req: Request, res: Response) {
  if (TasksControllerV2.isTasksOnlyReq(req.query))
    return TasksControllerV2.getTasksOnly(req, res);
  return TasksControllerV2.getList(req, res);
}

tasksApiRouter.post("/", taskCreateBodyValidator, verifyTaskCreationAccess(), guardTaskCreation(), safeControllerFunction(TasksController.create));
tasksApiRouter.get("/project/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(TasksController.getTasksByProject));

// Restricted views for guests - guests cannot access roadmap/gantt
tasksApiRouter.get("/roadmap", ganttTasksQueryParamsValidator, verifyGuestViewAccess('query', 'project_id', 'roadmap'), safeControllerFunction(TasksController.getGanttTasksByProject));
tasksApiRouter.get("/range", ganttTasksRangeParamsValidator, verifyGuestViewAccess('query', 'project_id', 'roadmap'), safeControllerFunction(TasksController.getTasksBetweenRange));

tasksApiRouter.get("/project/selected-tasks/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(TasksController.getSelectedTasksByProject));
tasksApiRouter.get("/project/unselected-tasks/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(TasksController.getUnselectedTasksByProject));
tasksApiRouter.get("/team", safeControllerFunction(TasksController.getProjectTasksByTeam));
tasksApiRouter.get("/quick-search", safeControllerFunction(TasksController.quickSearch));
tasksApiRouter.get(
  "/info",
  verifyTaskAccess("query", "task_id", { requireNotificationLink: true }),
  safeControllerFunction(TasksController.getById)
);
tasksApiRouter.post("/convert", verifyTaskAccess('body', 'id'), verifyTaskRolePermission('body', 'id', PROJECT_ROLE_PERMISSIONS.EDIT_TASKS), safeControllerFunction(TasksControllerV2.convertToTask));

// Allowed views for guests - kanban board
tasksApiRouter.get("/kanban/:id", idParamValidator, verifyProjectAccess('params', 'id'), verifyGuestViewAccess('params', 'id', 'kanban'), safeControllerFunction(TasksController.getProjectTasksByStatus));

// Allowed views for guests - list views (v2/v3)
tasksApiRouter.get("/list/columns/:id", idParamValidator, verifyProjectAccess('params', 'id', { allowPhaseOnly: true }), verifyGuestViewAccess('params', 'id', 'list'), safeControllerFunction(TaskListColumnsController.getProjectTaskListColumns));
tasksApiRouter.put("/list/columns/:id", idParamValidator, verifyProjectAccess('params', 'id'), verifyGuestViewAccess('params', 'id', 'list'), safeControllerFunction(TaskListColumnsController.toggleColumn));

tasksApiRouter.get("/list/v2/:id", idParamValidator, verifyProjectAccess('params', 'id', { allowPhaseOnly: true }), verifyGuestViewAccess('params', 'id', 'list'), safeControllerFunction(getList));
tasksApiRouter.get("/list/v3/:id", idParamValidator, verifyProjectAccess('params', 'id', { allowPhaseOnly: true }), verifyGuestViewAccess('params', 'id', 'list'), safeControllerFunction(TasksControllerV2.getTasksV3));

// Progress routes restricted for guests
tasksApiRouter.post("/refresh-progress/:id", idParamValidator, verifyProjectAccess('params', 'id'), verifyGuestViewAccess('params', 'id', 'reporting'), safeControllerFunction(TasksControllerV2.refreshTaskProgress));
tasksApiRouter.get("/progress-status/:id", idParamValidator, verifyProjectAccess('params', 'id'), verifyGuestViewAccess('params', 'id', 'reporting'), safeControllerFunction(TasksControllerV2.getTaskProgressStatus));

tasksApiRouter.get("/assignees/:id", idParamValidator, verifyProjectAccess('params', 'id', { allowPhaseOnly: true }), safeControllerFunction(TasksController.getProjectTaskAssignees));

tasksApiRouter.put("/bulk/status", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksStatusValidator, denyBlockedCompletion(bulkTaskIds, req => req.body?.status_id), safeControllerFunction(TasksController.bulkChangeStatus));
tasksApiRouter.put("/bulk/priority", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksPriorityValidator, denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.PRIORITY, bulkTaskIds), safeControllerFunction(TasksController.bulkChangePriority));
tasksApiRouter.put("/bulk/phase", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksPhaseValidator, denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.PHASE, bulkTaskIds), safeControllerFunction(TasksController.bulkChangePhase));

tasksApiRouter.put("/bulk/delete", verifyBulkTaskAccessMiddleware('body', 'tasks', PROJECT_ROLE_PERMISSIONS.DELETE_TASKS), mapTasksToBulkUpdate, bulkTasksValidator, safeControllerFunction(TasksController.bulkDelete));
tasksApiRouter.put("/bulk/archive", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksValidator, safeControllerFunction(TasksController.bulkArchive));
tasksApiRouter.put("/bulk/assign-me", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksValidator, denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.ASSIGNEES, bulkTaskIds), safeControllerFunction(TasksController.bulkAssignMe));
tasksApiRouter.put("/bulk/label", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksValidator, denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.LABELS, bulkTaskIds), safeControllerFunction(TasksController.bulkAssignLabel));
tasksApiRouter.put("/bulk/members", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksValidator, denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.ASSIGNEES, bulkTaskIds), denyAssigneesOutsideOwnTeam(bulkTaskIds, bulkMemberIds), safeControllerFunction(TasksController.bulkAssignMembers));
tasksApiRouter.put("/bulk/due-date", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksDueDateValidator, denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.DATES, bulkTaskIds), safeControllerFunction(TasksController.bulkChangeDueDate));
tasksApiRouter.put("/bulk/start-date", verifyBulkTaskAccessMiddleware(), mapTasksToBulkUpdate, bulkTasksStartDateValidator, denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.DATES, bulkTaskIds), safeControllerFunction(TasksController.bulkChangeStartDate));
tasksApiRouter.put("/duration/:id", verifyNonGuestTaskAccess('params', 'id'), denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.DATES, paramTaskId()), safeControllerFunction(TasksController.updateDuration));
tasksApiRouter.put("/status/:status_id/:task_id", kanbanStatusUpdateValidator, verifyNonGuestTaskAccess('params', 'task_id'), denyBlockedCompletion(paramTaskId('task_id'), req => req.params?.status_id), safeControllerFunction(TasksController.updateStatus));
// Group update endpoint (for drag-drop phase/status/priority changes) - must come before generic /:id
tasksApiRouter.put("/:id/group", idParamValidator, verifyNonGuestTaskAccess('params', 'id'), guardTaskGroupChange, safeControllerFunction(TasksController.updateTaskGroup));
tasksApiRouter.put("/:id", idParamValidator, tasksBodyValidator, verifyNonGuestTaskAccess('params', 'id'), guardTaskUpdate, safeControllerFunction(TasksController.update));
tasksApiRouter.delete("/:id", verifyNonGuestTaskAccess('params', 'id', PROJECT_ROLE_PERMISSIONS.DELETE_TASKS), safeControllerFunction(TasksController.deleteById));
tasksApiRouter.post("/quick-task", quickTaskBodyValidator, verifyTaskCreationAccess(), guardTaskCreation(), safeControllerFunction(TasksController.createQuickTask));
tasksApiRouter.post("/home-task", homeTaskBodyValidator, verifyTaskCreationAccess(), guardTaskCreation(), safeControllerFunction(TasksController.createHomeTask));
tasksApiRouter.post("/convert-to-subtask", verifyNonGuestTaskAccess('body', 'id'), safeControllerFunction(TasksControllerV2.convertToSubtask));
tasksApiRouter.post("/move-subtask", verifyNonGuestTaskAccess('body', 'id'), safeControllerFunction(TasksControllerV2.moveSubtask));
tasksApiRouter.get("/subscribers/:id", verifyTaskAccess('params', 'id'), safeControllerFunction(TasksControllerV2.getSubscribers));
tasksApiRouter.get("/search", verifyProjectAccess('query', 'projectId', { allowPhaseOnly: true }), safeControllerFunction(TasksControllerV2.searchTasks));
tasksApiRouter.get("/dependency-status", verifyTaskAccess('query', 'taskId'), safeControllerFunction(TasksControllerV2.getTaskDependencyStatus));

tasksApiRouter.put("/labels/:id", idParamValidator, verifyNonGuestTaskAccess('params', 'id'), denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.LABELS, paramTaskId()), safeControllerFunction(TasksControllerV2.assignLabelsToTask));

// Clipboard (copy / cut / paste) and undo. Permissions on the source tasks and on the destination are
// checked inside the services with the shared access helpers (project access, phase-only, overrides).
tasksApiRouter.post("/paste", safeControllerFunction(ClipboardController.pasteTasks));
tasksApiRouter.post("/paste/undo", safeControllerFunction(ClipboardController.undoPaste));
tasksApiRouter.post("/bulk/undo-delete", safeControllerFunction(ClipboardController.undoBulkDelete));
tasksApiRouter.post("/bulk/snapshot-values", safeControllerFunction(ClipboardController.snapshotValues));
tasksApiRouter.post("/bulk/restore-values", safeControllerFunction(ClipboardController.restoreValues));

tasksApiRouter.post("/move-project", moveTaskProjectValidator, verifyMoveProjectWorkspace,
  verifyProjectAccess("body", "source_project_id"),
  verifyNonGuestProjectAccess("body", "source_project_id"),
  verifyProjectAccess("body", "destination_project_id"),
  verifyNonGuestProjectAccess("body", "destination_project_id"),
  verifyBulkTaskAccessMiddleware("body", "task_ids"),
  safeControllerFunction(TasksControllerV2.moveTasksToProject));

// Task approval (Team Lead / Head approval before Done). Reading is open to anyone who sees the task;
// changing it is decided per task in the controller (task-edit-restrictions.ts).
tasksApiRouter.get("/:id/approval", idParamValidator, verifyTaskAccess('params', 'id'), safeControllerFunction(TaskApprovalController.get));
tasksApiRouter.put("/:id/approval", idParamValidator, verifyTaskAccess('params', 'id'), safeControllerFunction(TaskApprovalController.update));

// Reporters: people who follow the task. Anyone who sees the task sees them; changing them follows the
// same rules as changing the assignees.
tasksApiRouter.get("/:id/reporters", idParamValidator, verifyTaskAccess('params', 'id'), safeControllerFunction(TaskReportersController.get));
tasksApiRouter.put("/:id/reporters/:teamMemberId", idParamValidator, verifyNonGuestTaskAccess('params', 'id'), denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.ASSIGNEES, paramTaskId()), safeControllerFunction(TaskReportersController.add));
tasksApiRouter.delete("/:id/reporters/:teamMemberId", idParamValidator, verifyNonGuestTaskAccess('params', 'id'), denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.ASSIGNEES, paramTaskId()), safeControllerFunction(TaskReportersController.remove));

// Add custom column value update route
tasksApiRouter.put("/:taskId/custom-column", verifyNonGuestTaskAccess('params', 'taskId'), TasksControllerV2.updateCustomColumnValue);

export default tasksApiRouter;
