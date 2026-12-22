import { Task } from '@/types/task-management.types';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';

/** A board task in the task list's shape, for the phone task sheet. */
export const boardTaskToTask = (task: IProjectTask): Task => {
  const labels = (task.labels ?? []).filter(label => !!label.id);
  return {
    id: task.id ?? '',
    name: task.name,
    title: task.name,
    task_key: task.task_key,
    status: task.status_id || task.status || '',
    priority: task.priority || '',
    phase: task.phase_name,
    assignees: (task.assignees ?? [])
      .map(assignee => assignee.team_member_id)
      .filter((id): id is string => !!id),
    assignee_names: task.names,
    labels: labels.map(label => ({
      id: label.id!,
      name: label.name ?? '',
      color: label.color_code || label.color || '',
    })),
    all_labels: (task.all_labels ?? [])
      .filter(label => !!label.id)
      .map(label => ({
        id: label.id!,
        name: label.name ?? '',
        color_code: label.color_code || label.color || '',
      })),
    startDate: task.start_date?.slice(0, 10),
    dueDate: task.end_date?.slice(0, 10),
    completedAt: task.completed_at,
    parent_task_id: task.parent_task_id,
    sub_tasks_count: task.sub_tasks_count,
    assignee_scope_readonly: task.assignee_scope_readonly,
    created_at: task.created_at ?? '',
    updated_at: task.updated_at ?? '',
  };
};
