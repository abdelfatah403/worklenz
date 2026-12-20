import { IMyTask } from './my-tasks.types';
import type { Dayjs } from 'dayjs';

export interface IHomeTasksConfig {
  current_tab: string | null; // active tab in list view
  selected_date: Dayjs | null; // selected date in calendar view
  tasks_group_by: number; // tasks assigned to me / assigned by me
  current_view: number; // list view or calendar view
  is_calendar_view: boolean;
  time_zone: string;
  // Server-side pagination/filtering (My Tasks view) — all optional/additive.
  // Absent means the legacy full-fetch-then-client-filter behavior, which is
  // what TasksList.tsx / HomeContinueCard.tsx still rely on.
  index?: number;
  size?: number;
  status?: string[];
  priorityIds?: string[];
  projectIds?: string[];
  assigneeIds?: string[];
  search?: string;
  sortField?: string;
  sortOrder?: 'asc' | 'desc';
  /** Sorts the tasks that share `sortField`, such as the tasks of one project. */
  thenSortField?: string;
  thenSortOrder?: 'asc' | 'desc';
  overdueOnly?: boolean;
  noDueOnly?: boolean;
  /** First and last day (YYYY-MM-DD) a task may be due. */
  dueFrom?: string;
  dueTo?: string;
  /** Ask the server to put the user's pinned tasks first within the tab (Today's Priorities). */
  pinFirst?: boolean;
}

export interface IHomeTasksModel {
  tasks: IMyTask[];
  total: number;
  today: number;
  upcoming: number;
  overdue: number;
  no_due_date: number;
  in_progress: number;
}

export type MyTasksViewId = 'assigned_to_me' | 'assigned_by_me' | 'reporter' | 'all';

/** The numbers around the My Tasks list. */
export interface IMyTasksOverview {
  today: string;
  counts: Record<MyTasksViewId, number>;
  /** How many tasks of a project are due on a day: a date, or 'late', 'later' or 'none'. */
  due: { day: string; project_color: string | null; count: number }[];
}

export interface IHomeTaskFilterOptionProject {
  project_id: string;
  project_name: string;
}

export interface IHomeTaskFilterOptionStatus {
  name: string;
}

export interface IHomeTaskFilterOptionAssignee {
  team_member_id: string;
  name: string;
}

export interface IHomeTaskFilterOptions {
  projects: IHomeTaskFilterOptionProject[];
  statuses: IHomeTaskFilterOptionStatus[];
  assignees: IHomeTaskFilterOptionAssignee[];
}

export interface IPersonalTask {
  name: string;
  color_code: '#000';
  end_date?: string;
}

export interface IHomeCalendarTaskAssignee {
  team_member_id: string;
  name: string;
  avatar_url?: string | null;
}

export interface IHomeCalendarTask {
  id: string;
  name: string;
  project_id: string;
  status_id: string;
  end_date: string;
  project_name: string | null;
  project_color: string | null;
  client_id: string | null;
  client_name: string | null;
  priority_id: string | null;
  priority_name: string | null;
  priority_color: string | null;
  status_name: string | null;
  status_color: string | null;
  is_todo: boolean;
  is_doing: boolean;
  is_completed: boolean;
  assignees: IHomeCalendarTaskAssignee[];
}

interface IHomeTaskSummary {
  id: string;
  name: string;
  project_id: string;
  project_name: string | null;
  project_color: string | null;
  /** The calendar day (YYYY-MM-DD) in the user's time zone. */
  day: string | null;
}

/** A task on the week board: open ones sit on their deadline, finished ones on the day they were finished. */
export interface IHomeWeekTask extends IHomeTaskSummary {
  day: string;
  is_done: boolean;
}

export interface IHomeWeek {
  start: string;
  end: string;
  tasks: IHomeWeekTask[];
}

export interface IHomeNextUp extends IHomeTaskSummary {
  logged_seconds: number;
}

export interface IHomeProjectProgress {
  id: string;
  name: string;
  color: string | null;
  total: number;
  done: number;
  doing: number;
  late: number;
  /** The open task due next, today at the earliest. */
  next_task_name: string | null;
  next_task_day: string | null;
}

/** Time the user logged on one project in one day. */
export interface IHomeTimeLog {
  day: string;
  project_id: string;
  project_name: string;
  project_color: string | null;
  seconds: number;
}

export interface IHomeTimeWeek {
  start: string;
  end: string;
  /** What the team plans to work in a week; 0 when it isn't set. */
  planned_seconds: number;
  logs: IHomeTimeLog[];
}

export interface IHomeTeammate {
  team_member_id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  due_today: number;
  /** null unless the user may see this person's work (owners, admins and their team lead). */
  late: number | null;
  timer: { task_id: string; task_name: string; project_id: string; started_at: string } | null;
  /** The last day of their time off, when today is in it. */
  off_until: string | null;
  /** Their late tasks, oldest first (at most 20; empty unless `late` is shown). */
  late_tasks?: IHomeLateTask[];
}

/** The projects of a teammate (Home > My Team): those the caller can open, and how many others. */
export interface IHomeMemberProjects {
  projects: { id: string; name: string; color: string | null; status: string | null; archived: boolean }[];
  hidden: number;
}

/** A late task of a teammate, as Home > My Team lists it. */
export interface IHomeLateTask {
  id: string;
  name: string;
  project_id: string;
  project_name: string;
  end_date: string | null;
}

/** A task someone else has to finish for the user. */
export interface IHomeWaitingTask extends IHomeTaskSummary {
  people: { team_member_id: string; user_id: string | null; name: string; avatar_url: string | null }[];
  /** The user's own task that can't go on until this one is done. */
  blocks_task_name: string | null;
  is_nudged: boolean;
}

/** An unread task comment; one per task, the newest. */
export interface IHomeUnreadComment {
  id: string;
  task_id: string;
  task_name: string;
  project_id: string;
  is_mention: boolean;
  unread_count: number;
  author_team_member_id: string | null;
  author_name: string;
  author_avatar_url: string | null;
  excerpt: string;
  created_at: string;
}
