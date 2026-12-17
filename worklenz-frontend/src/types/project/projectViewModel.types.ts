import { IProject } from '@/types/project/project.types';
import { ITeamMemberViewModel } from '../teamMembers/teamMembersGetResponse.types';
import { ITask } from '../tasks/task.types';
import { InlineMember } from '../teamMembers/inlineMember.types';
import { StatusCategoryOrder } from './status-category-order.types';
import { ITaskFieldPermissionFlags } from '@/types/tasks/task-approval.types';

export interface IProjectPermissions {
  settings: boolean;
  statuses: boolean;
  phases: boolean;
  customColumns: boolean;
  members: {
    add: boolean;
    removeMember: boolean;
    changeMemberRole: boolean;
  };
  tasks: boolean;
  saveAsTemplate: boolean;
  /** Manage finance (budget, rate cards, fixed costs). */
  finance: boolean;
  /** Read-only view of the Finance tab (every non-guest project member). */
  financeView?: boolean;
  archive: boolean;
  delete: boolean;
  move: boolean;
  assignPm: boolean;
  insights: boolean;
  files: boolean;
  updates: boolean;
  docs: boolean;
  roadmap: boolean;
  workload: boolean;
}

/** One person who owns one or more phases of a project (projects list "Phase owners" column). */
export interface IProjectPhaseOwner {
  team_member_id: string;
  name: string;
  avatar_url?: string | null;
  /** Names of the phases they own, in the project's phase order. */
  phases: string[];
}

export interface IProjectViewModel extends IProject {
  /** Member field restrictions and the done gate for the current user (task-approval.types.ts). */
  task_field_permissions?: ITaskFieldPermissionFlags;
  /** Owners of the project's phases; empty when there are none or phase assignees are off. */
  phase_owners?: IProjectPhaseOwner[];
  task_role_permissions?: {
    create_tasks: boolean;
    edit_tasks: boolean;
    delete_tasks: boolean;
    comment: boolean;
    /** Phase-only access: the only phases new tasks may be created in. Absent otherwise. */
    create_task_phase_ids?: string[];
  };
  status_category_order?: StatusCategoryOrder | null;
  key?: string;
  client_name?: string | null;
  project_owner?: string;
  updated_at?: string;
  updated_at_string?: string;
  status?: string;
  status_color?: string;
  status_icon?: string;
  start_date?: string | null;
  end_date?: string | null;
  phase_label?: string;
  /** Delivery mode: general PM vs software (issues/sprints/backlog). */
  project_type?: ProjectType;
  /** Software projects: archive Done issues when a sprint is completed. */
  auto_archive_on_sprint_complete?: boolean;
  /** Software projects: start / complete sprints automatically on their dates. */
  auto_start_complete_sprints?: boolean;
  /** Software projects: allowed story point values. */
  story_point_scale?: number[];
  category_name?: string;
  category_color?: string;
  category_id?: string | null;
  health_id?: string | null;
  task_count?: number;
  members_count?: number;
  progress?: number;
  all_tasks_count?: number;
  completed_tasks_count?: number;

  favorite?: boolean;
  archived?: boolean;
  loading?: boolean;
  collapsed?: boolean;
  subscribed?: boolean;

  members?: ITeamMemberViewModel[];
  owner?: ITeamMemberViewModel | null;
  tasks?: ITask[];
  names?: Array<InlineMember>;

  project_manager?: ITeamMemberViewModel | null;
  project_manager_id?: string | null;

  priority_id?: string | null;
  priority_name?: string | null;
  priority_color?: string | null;
  priority_color_dark?: string | null;

  team_member_default_view?: string;
  task_list_group_by?: 'status' | 'priority' | 'phase' | 'assignee';
  board_group_by?: 'status' | 'priority' | 'phase' | 'assignee';
  working_days?: number;

  id?: string;
  name?: string;
  description?: string;
  notes?: string;
  color_code?: string;
  status_id?: string;
  status_name?: string;
  status_color_dark?: string;
  health_name?: string;
  health_color?: string;
  health_color_dark?: string;
  category_color_dark?: string;
  client_id?: string;
  total_tasks?: number;
  completed_tasks?: number;
  tasks_progress?: number;
  man_days?: number;
  hours_per_day?: number;
  default_view?: string;
  task_key_prefix?: string;
  use_manual_progress?: boolean;
  use_weighted_progress?: boolean;
  use_time_progress?: boolean;
  auto_assign_task_creator?: boolean;
  restrict_task_creation?: boolean;
  phase_assignees_enabled?: boolean;
  /** When true, normal members can see the Client's team tab on Members. */
  members_can_view_client_team?: boolean;
  restrict_tasks_to_assignee?: boolean;
  auto_assign_subtask_phase?: boolean;
  currency?: string;
  budget?: number;
  calculation_method?: 'hourly' | 'man_days';
  is_guest?: boolean; // Indicates if current user is a guest in this project

  /** Current user's project-scoped permissions (from GET project). Key UI by project id. */
  permissions?: IProjectPermissions | null;
  is_project_manager?: boolean;
  /** True when the user is on the Waymark list (the Waymark tab is shown only to them). */
  waymark_access?: boolean;
  /** Owner or Admin: sees the Waymark tab to choose who may use it, even when not on the list. */
  waymark_can_manage?: boolean;
  /**
   * Link to the project's WhatsApp group. Returned only to the team Owner/Admin and the project's
   * Project Managers; absent for everyone else.
   */
  whatsapp_group_url?: string | null;
  /** True when the current user may edit the WhatsApp group link (Owner/Admin or PM with settings). */
  can_manage_whatsapp_group?: boolean;
  /** Link to the project's interactive tour; visible to everyone with access to the project. */
  interactive_tour_url?: string | null;
  /**
   * Phase-only access: not a project member, but assigned to phases of the project. Only the
   * tasks of those phases are returned by the API, and only the task views are shown.
   */
  is_phase_only?: boolean;
  /** Current user's finance access on this project. */
  finance_access?: boolean;
  can_create_projects_from_templates?: boolean;
}

/**
 * `general` and `software` change how a project behaves; the real-estate types only label it (they behave
 * like `general`). See lib/project/project-types.ts.
 */
export type ProjectType =
  | 'general'
  | 'software'
  | 'apartments'
  | 'villas'
  | 'apartments_villas'
  | 'mall'
  | 'residential_tower'
  | 'commercial_tower'
  | 'apartments_mall'
  | 'lands';
