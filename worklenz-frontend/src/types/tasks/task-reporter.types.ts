/** Someone who follows a task. Not its creator, which is `task.reporter` (a name). */
export interface ITaskReporter {
  team_member_id: string;
  user_id?: string | null;
  name: string;
  avatar_url?: string | null;
  color_code?: string;
}

/** A project member who can be picked as a reporter. */
export interface IReporterCandidate extends ITaskReporter {
  email?: string | null;
  is_assignee: boolean;
}

export interface ITaskReportersView {
  reporters: ITaskReporter[];
  candidates: IReporterCandidate[];
}

/** Socket: TASK_REPORTERS_CHANGE */
export interface ITaskReportersChangeEvent {
  task_id: string;
  reporters: ITaskReporter[];
}
