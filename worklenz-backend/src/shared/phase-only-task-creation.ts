import db from "../config/db";
import { getProjectRoleContext, getProjectRolePermissionFlags } from "./project-role-permissions";
import { log_error } from "./utils";

/**
 * Task creation by a phase-only assignee (phase-only-access.ts: not a project member, an assignee of
 * phases of the project). They may create:
 * - a top-level task only in one of the phases they are an assignee of: a phase they name must be one
 *   of theirs, and a task created without a phase (e.g. from a status group) goes to their first phase;
 * - a subtask only under a parent task that belongs to one of those phases (its own phase, or its
 *   parent's for a nested subtask); the subtask takes the parent's phase.
 * The new task is therefore always in their phases, so they keep seeing it.
 *
 * Every creation path calls this before its usual project-level "Create tasks" check, which a
 * phase-only assignee never passes (they are not a project member).
 */

export interface IPhaseOnlyCreationTarget {
  phaseId?: string | null;
  parentTaskId?: string | null;
}

export type PhaseOnlyCreationDecision =
  /** Not phase-only on this project: the usual checks apply. */
  | { kind: "not_phase_only" }
  /** Allowed: create the task in this phase. */
  | { kind: "allowed"; phaseId: string }
  | { kind: "denied" };

const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** Phase of a parent task in the project (its own, or its parent's for a nested subtask); null when none. */
const getParentTaskPhaseId = async (parentTaskId: string, projectId: string): Promise<string | null> => {
  const result = await db.query(
    `SELECT COALESCE(
              (SELECT tp.phase_id FROM task_phase tp WHERE tp.task_id = t.id LIMIT 1),
              (SELECT tp2.phase_id FROM task_phase tp2 WHERE tp2.task_id = t.parent_task_id LIMIT 1)
            ) AS phase_id
     FROM tasks t
     WHERE t.id = $1::UUID AND t.project_id = $2::UUID`,
    [parentTaskId, projectId]
  );
  return (result.rows[0] as { phase_id: string | null } | undefined)?.phase_id ?? null;
};

export async function resolvePhaseOnlyTaskCreation(
  userId: string | null | undefined,
  projectId: string | null | undefined,
  target: IPhaseOnlyCreationTarget
): Promise<PhaseOnlyCreationDecision> {
  if (!userId || !projectId) return { kind: "not_phase_only" };
  // One cheap lookup for everyone else; only a phase-only assignee reads their grants and phases.
  const context = await getProjectRoleContext(userId, projectId);
  if (!context?.isPhaseOnly || context.overrideLevel) return { kind: "not_phase_only" };

  const flags = await getProjectRolePermissionFlags(userId, projectId);
  const phaseIds = flags.create_task_phase_ids;
  if (!phaseIds) return { kind: "not_phase_only" };
  if (!flags.create_tasks || !phaseIds.length) return { kind: "denied" };

  try {
    if (isNonEmptyString(target.parentTaskId)) {
      const parentPhaseId = await getParentTaskPhaseId(target.parentTaskId, projectId);
      return parentPhaseId && phaseIds.includes(parentPhaseId)
        ? { kind: "allowed", phaseId: parentPhaseId }
        : { kind: "denied" };
    }
    if (isNonEmptyString(target.phaseId)) {
      return phaseIds.includes(target.phaseId) ? { kind: "allowed", phaseId: target.phaseId } : { kind: "denied" };
    }
    return { kind: "allowed", phaseId: phaseIds[0] };
  } catch (error) {
    log_error(error);
    return { kind: "denied" };
  }
}
