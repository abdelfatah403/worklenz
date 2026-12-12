/** Admin Center > Access Overview (backend: services/access-overview.service.ts). */

export type AccessLevel = 'whole_project' | 'phases' | 'tasks';

export type ProjectAccessKind =
  | 'admin'
  | 'project_manager'
  | 'team_lead'
  | 'member_whole_project'
  | 'member_assigned_tasks'
  | 'phase_only'
  | 'guest'
  | 'no_access';

export type MemberAccessType = 'all_projects' | 'whole_projects' | 'phases' | 'tasks' | 'mixed' | 'none';

export type OverviewRole = 'Owner' | 'Admin' | 'Team Lead' | 'Member' | 'Guest';

export interface IAccessOverviewPhase {
  id: string;
  name: string;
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
