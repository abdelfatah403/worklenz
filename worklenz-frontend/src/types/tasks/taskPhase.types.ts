export type SprintStatus = 'planned' | 'active' | 'completed';

export interface ITaskPhaseAssignee {
  id: string;
  name: string;
  avatar_url?: string | null;
  /** This assignee is the owner of the phase (at most one per phase). */
  is_owner?: boolean;
}

/**
 * Someone who can be assigned to a phase: any active, non-guest member of the project's team.
 * Not a project member → they get phase-only access (they see only the phases they are assigned to).
 */
export interface IPhaseAssigneeCandidate {
  /** team_members.id */
  id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  role_name: string | null;
  pending_invitation: boolean;
  is_project_member: boolean;
}

export interface ITaskPhase {
  id: string;
  name: string;
  color_code: string;
  sort_index: number;
  default_assignee_id?: string | null;
  default_assignee_name?: string | null;
  default_assignee_avatar_url?: string | null;
  default_assignee_ids?: string[];
  default_assignees?: ITaskPhaseAssignee[];
  /** team_members.id of the phase's owner (one of its assignees), or null when it has none. */
  owner_team_member_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  sprint_status?: SprintStatus;
  sprint_goal?: string | null;
  /** Issues moved into the active sprint after it started. */
  scope_added_count?: number;
  /** Active sprint health metrics (0 for non-active phases). */
  issue_count?: number;
  done_issue_count?: number;
  total_points?: number;
  done_points?: number;
  blocked_issue_count?: number;
  high_priority_open_count?: number;
  usage?: number;
}
