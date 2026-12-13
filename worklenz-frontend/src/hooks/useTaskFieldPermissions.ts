import { useMemo } from 'react';
import { useAppSelector } from '@/hooks/useAppSelector';
import {
  ITaskFieldPermissions,
  toTaskFieldPermissions,
} from '@/features/task-restrictions/task-restrictions.utils';
import { ITaskFieldPermissionFlags } from '@/types/tasks/task-approval.types';

/**
 * Member field restrictions and the done gate for the current user in the current project
 * (`project.task_field_permissions`). Pass flags explicitly outside the project view.
 */
const useTaskFieldPermissions = (
  flagsOverride?: ITaskFieldPermissionFlags | null
): ITaskFieldPermissions => {
  const projectFlags = useAppSelector(state => state.projectReducer?.project?.task_field_permissions);
  const flags = flagsOverride !== undefined ? flagsOverride : projectFlags;
  return useMemo(() => toTaskFieldPermissions(flags), [flags]);
};

export default useTaskFieldPermissions;
