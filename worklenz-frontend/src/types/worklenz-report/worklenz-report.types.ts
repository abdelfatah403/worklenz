export interface IWorklenzReportMemberSummary {
  id: string;
  team_member_id: string;
  user_id: string | null;
  team_id: string;
  team_name: string;
  name: string;
  email: string;
  avatar_url: string | null;
  role_name: string;
  job_title: string | null;
  active: boolean;
  created_at: string;
  projects_count: number;
  tasks_count: number;
  completed_tasks_count: number;
  overdue_tasks_count: number;
  total_time_minutes: number;
}

export interface IWorklenzReportTeam {
  id: string;
  name: string;
  created_at: string;
  projects_count: number;
  members_count: number;
  tasks_count: number;
  completed_tasks_count: number;
  total_time_minutes: number;
  members: IWorklenzReportMemberSummary[];
}

export interface IWorklenzReportTotals {
  teams_count: number;
  members_count: number;
  projects_count: number;
  tasks_count: number;
  completed_tasks_count: number;
  total_time_minutes: number;
}

export interface IWorklenzReportTeamsResponse {
  teams: IWorklenzReportTeam[];
  totals: IWorklenzReportTotals;
}

export interface IWorklenzReportMemberProfile {
  id: string;
  team_member_id: string;
  user_id: string | null;
  team_id: string;
  team_name: string;
  name: string;
  email: string;
  avatar_url: string | null;
  role_name: string;
  job_title: string | null;
  active: boolean;
  created_at: string;
}

export interface IWorklenzReportMemberStats {
  total_tasks: number;
  todo_tasks: number;
  in_progress_tasks: number;
  completed_tasks: number;
  overdue_tasks: number;
  projects_count: number;
  total_time_minutes: number;
  total_time_logs: number;
}

export interface IWorklenzReportProjectItem {
  id: string;
  name: string;
  color_code: string | null;
  status_name: string | null;
  status_color: string | null;
  tasks_count: number;
  completed_tasks_count: number;
  total_time_minutes: number;
}

export interface IWorklenzReportTaskItem {
  id: string;
  name: string;
  project_id: string;
  project_name: string;
  project_color: string | null;
  status_name: string | null;
  status_color: string | null;
  status_color_dark: string | null;
  is_todo: boolean;
  is_doing: boolean;
  is_completed: boolean;
  priority_name: string | null;
  priority_color: string | null;
  start_date: string | null;
  end_date: string | null;
  completed_at: string | null;
  total_minutes: number;
  logged_minutes: number;
  archived: boolean;
  created_at: string;
}

export interface IWorklenzReportTimeLogItem {
  id: string;
  task_id: string;
  task_name: string;
  project_id: string;
  project_name: string;
  project_color: string | null;
  time_spent: number;
  description: string | null;
  created_at: string;
  logged_by_timer: boolean;
}

export interface IWorklenzReportMemberDetailResponse {
  member: IWorklenzReportMemberProfile;
  summary: IWorklenzReportMemberStats;
  projects: IWorklenzReportProjectItem[];
  tasks: IWorklenzReportTaskItem[];
  time_logs: IWorklenzReportTimeLogItem[];
}
