/** Admin Center > Access Overview (backend: services/access-overview.service.ts). */

export type AccessLevel = 'whole_project' | 'phases' | 'tasks';

export type ProjectAccessKind =
  | 'admin'
  | 'project_manager'
  | 'team_lead'
  | 'member_whole_project'
  | 'member_assigned_tasks'
  | 'team_lead_team_tasks'
  | 'phase_only'
  | 'selected_tasks'
  | 'guest'
  | 'no_access';

export type MemberAccessType = 'all_projects' | 'whole_projects' | 'phases' | 'tasks' | 'mixed' | 'none';

export type OverviewRole = 'Owner' | 'Admin' | 'Team Lead' | 'Member' | 'Guest';

export interface IAccessOverviewPhase {
  id: string;
  name: string;
}

/** Access set by an Owner/Admin for one person on one project (backend shared/project-access-overrides.ts). */
export type AccessOverrideLevel = 'whole_project' | 'phases' | 'tasks' | 'none';

/** An override behind a project line ("Set by admin"). */
export interface IAccessOverviewOverride {
  level: AccessOverrideLevel;
  updated_at: string;
  updated_by_name: string | null;
  granted_task_count: number;
}

export interface IAccessOverviewProject {
  project_id: string;
  project_name: string;
  kind: ProjectAccessKind;
  level: AccessLevel | null;
  phases: IAccessOverviewPhase[];
  phase_grouping_limited: boolean;
  tabs: {
    settings: boolean;
    members: boolean;
    finance: boolean;
    insights: boolean;
    files: boolean;
  };
  /** The override behind this line; null/absent = access comes from membership ("Automatic"). */
  override?: IAccessOverviewOverride | null;
}

export interface IAccessOverviewMember {
  team_member_id: string;
  user_id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  role: OverviewRole;
  is_admin: boolean;
  flags: {
    can_assign_project_team_leads: boolean;
    can_create_projects_from_templates: boolean;
  };
  access_type: MemberAccessType;
  counts: {
    whole_projects: number;
    phase_projects: number;
    phases: number;
    task_projects: number;
  };
  projects: IAccessOverviewProject[];
}

export interface IAccessOverview {
  generated_at: string;
  team_id: string;
  total_projects: number;
  members: IAccessOverviewMember[];
}

/** "View as" state carried in the session built for the viewed member (backend shared/view-as.ts). */
export interface IViewAsSessionInfo {
  active: true;
  actor_user_id: string;
  actor_name: string | null;
  target_team_member_id: string;
  target_user_id: string;
  target_name: string | null;
  started_at: string;
}

/** A task in the Edit drawer's picker and lists (backend services/project-access-override.service.ts). */
export interface IAccessOverrideTask {
  id: string;
  task_key: string;
  name: string;
  parent_task_id: string | null;
  phase_id: string | null;
  phase_name: string | null;
  phase_color: string | null;
  status_name: string | null;
  status_color: string | null;
}

export interface IAccessOverridePhase {
  id: string;
  name: string;
  color_code: string | null;
  granted: boolean;
  /** The person is an assignee of this phase: they see it under a 'phases' override anyway. */
  assigned: boolean;
  /** The person is the owner of this phase (one of its assignees, marked as owner). */
  is_owner?: boolean;
}

/** GET/PUT/DELETE /admin-center/access-overview/members/:teamMemberId/projects/:projectId */
export interface IAccessOverrideDetails {
  member: {
    team_member_id: string;
    user_id: string;
    name: string | null;
    email: string | null;
    avatar_url: string | null;
    role: OverviewRole;
    is_guest: boolean;
  };
  project: { id: string; name: string; key: string | null; color_code: string | null };
  is_project_member: boolean;
  current: {
    kind: ProjectAccessKind;
    level: AccessLevel | null;
    phase_ids: string[];
    phase_grouping_limited: boolean;
  };
  override: {
    level: AccessOverrideLevel;
    created_at: string;
    updated_at: string;
    updated_by_name: string | null;
  } | null;
  phase_assignees_enabled: boolean;
  phases: IAccessOverridePhase[];
  granted_tasks: IAccessOverrideTask[];
  assigned_tasks: IAccessOverrideTask[];
  assigned_task_count: number;
}

export interface IAccessOverridePayload {
  level: AccessOverrideLevel;
  phase_ids?: string[];
  task_ids?: string[];
}

export interface IAccessOverrideProjectOption {
  id: string;
  name: string;
  key: string | null;
  color_code: string | null;
}
