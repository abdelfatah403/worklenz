export interface ITaskDependency {
  id?: string;
  task_id?: string;
  task_name?: string;
  dependency_type?: IDependencyType;
  related_task_id?: string;
  related_task_name?: string;
  task_key?: string;
  /** The blocking task: where it stands, who has it and when it is due. */
  end_date?: string | null;
  status_category?: { is_done?: boolean; is_doing?: boolean } | null;
  status_name?: string | null;
  assignee_name?: string | null;
}

export enum IDependencyType {
  BLOCKED_BY = 'blocked_by',
}
