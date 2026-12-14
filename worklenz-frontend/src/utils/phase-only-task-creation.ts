/**
 * Phase-only assignees (not project members, assigned to phases of the project) create tasks only in
 * the phases they are assigned to. The project sends those phases with `task_role_permissions`
 * (`create_task_phase_ids`); the server forces a task created without a phase into the first one and
 * refuses any other phase, so the UI offers "Add task" only where it will be accepted.
 */

export interface ITaskCreatePhaseScope {
  create_task_phase_ids?: string[];
}

/**
 * Whether a new top-level task may be added to a group. Not limited (no phase list): always. When
 * grouped by phase: only in the user's own phase groups. Other groupings: when they have a phase
 * (the server puts the task in it).
 */
export const canCreateTopLevelTaskInGroup = (
  permissions: ITaskCreatePhaseScope | null | undefined,
  grouping: string | null | undefined,
  groupId: string | null | undefined
): boolean => {
  const phaseIds = permissions?.create_task_phase_ids;
  if (!phaseIds) return true;
  if (!phaseIds.length) return false;
  if (grouping !== 'phase') return true;
  return !!groupId && phaseIds.includes(groupId);
};
