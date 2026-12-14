import { NextFunction } from "express";

import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { UNMAPPED } from "../shared/constants";
import { PROJECT_ROLE_PERMISSIONS } from "../shared/organization-permissions";
import { resolvePhaseOnlyTaskCreation } from "../shared/phase-only-task-creation";
import { checkProjectRolePermission, getProjectRoleContext } from "../shared/project-role-permissions";
import { sendRestrictionResponse, TASK_RESTRICTION_CODES } from "../shared/task-edit-restrictions";
import { log_error } from "../shared/utils";
import { verifyNonGuestProjectAccess } from "./verify-project-access";

/** The phase a creation body names (`phase_id`), "Unmapped" and blanks meaning none. */
export const readRequestedPhaseId = (value: unknown): string | null =>
  typeof value === "string" && value.trim() && value.trim() !== UNMAPPED ? value.trim() : null;

/** The parent task a creation body names (`parent_task_id`, or `parentTaskId`). */
export const readRequestedParentTaskId = (body: Record<string, unknown>): string | null => {
  const value = body.parent_task_id ?? body.parentTaskId;
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

/**
 * "Create tasks" on the project of the body (`body[fieldName]`). A phase-only assignee passes only for
 * a task in one of their phases or a subtask under a task of those phases (phase-only-task-creation.ts):
 * the body's `phase_id` is then set to that phase, and any other target is refused with a translated
 * message. Everyone else goes through verifyNonGuestProjectAccess with "Create tasks".
 */
export function verifyTaskCreationAccess(fieldName = "project_id") {
  const verifyProjectCreate = verifyNonGuestProjectAccess("body", fieldName, PROJECT_ROLE_PERMISSIONS.CREATE_TASKS);

  return async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const projectId = body[fieldName];
    if (typeof projectId === "string" && projectId) {
      try {
        const decision = await resolvePhaseOnlyTaskCreation(req.user?.id, projectId, {
          phaseId: readRequestedPhaseId(body.phase_id),
          parentTaskId: readRequestedParentTaskId(body),
        });
        if (decision.kind === "denied") {
          return sendRestrictionResponse(res, req.user?.id, TASK_RESTRICTION_CODES.PHASE_CREATE_FORBIDDEN);
        }
        if (decision.kind === "allowed") {
          body.phase_id = decision.phaseId;
          return next();
        }
      } catch (error) {
        // Fall through to the project-level check, which a phase-only assignee never passes.
        log_error(error);
      }
    }
    return verifyProjectCreate(req, res, next);
  };
}

/**
 * Task duplication (after verifyNonGuestTaskAccess with "Create tasks", which a phase-only assignee
 * passes only for a task of their phases). A copy in the same project keeps the task's phase, so it
 * stays in their phases. A phase-scoped user copying to another project needs "Create tasks" there.
 */
export const guardPhaseOnlyDuplicate = async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const sourceProjectId = typeof body.project_id === "string" ? body.project_id : null;
  const destinationProjectId =
    typeof body.destination_project_id === "string" && body.destination_project_id
      ? body.destination_project_id
      : sourceProjectId;
  const userId = req.user?.id;
  if (!userId || !sourceProjectId || destinationProjectId === sourceProjectId) return next();

  try {
    const context = await getProjectRoleContext(userId, sourceProjectId);
    if (!context?.isPhaseOnly) return next();
    if ((await checkProjectRolePermission(userId, destinationProjectId, PROJECT_ROLE_PERMISSIONS.CREATE_TASKS)).allowed) {
      return next();
    }
  } catch (error) {
    log_error(error);
  }
  return sendRestrictionResponse(res, userId, TASK_RESTRICTION_CODES.PHASE_CREATE_FORBIDDEN);
};
