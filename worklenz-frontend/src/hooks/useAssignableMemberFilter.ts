import { useCallback, useMemo } from 'react';
import { useAppSelector } from '@/hooks/useAppSelector';

interface IAssignableMemberRef {
  id?: string;
  selected?: boolean;
}

/**
 * "Team Leads and Heads only assign tasks to their own team" in the assignee pickers of the current
 * project (`project.task_field_permissions.assignable_team_member_ids`). A limited Team Lead / Head only
 * sees themselves and their own team, plus the people already on the task (so they can be unassigned).
 * Everyone else, and every picker outside a project, sees the full list. The server enforces the rule
 * (worklenz-backend/src/shared/task-edit-restrictions.ts, rule D); this only decides what to show.
 */
const useAssignableMemberFilter = (): ((member: IAssignableMemberRef) => boolean) => {
  const assignableIds = useAppSelector(
    state => state.projectReducer?.project?.task_field_permissions?.assignable_team_member_ids
  );
  const assignable = useMemo(
    () => (Array.isArray(assignableIds) ? new Set(assignableIds) : null),
    [assignableIds]
  );
  return useCallback(
    (member: IAssignableMemberRef) =>
      !assignable || member.selected === true || (!!member.id && assignable.has(member.id)),
    [assignable]
  );
};

export default useAssignableMemberFilter;
