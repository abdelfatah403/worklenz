/** Task approval ("Team Lead approved" / "Head approved") and the done gate. Mirrors the backend. */
export type TaskApprovalState =
  | 'none'
  | 'pending'
  | 'team_lead_approved'
  | 'head_approved'
  | 'rejected';

export const TASK_APPROVAL_STATES: TaskApprovalState[] = [
  'none',
  'pending',
  'team_lead_approved',
  'head_approved',
  'rejected',
];

export const TASK_RESTRICTION_CODES = {
  FIELD_RESTRICTED: 'MEMBER_FIELD_RESTRICTED',
  APPROVAL_REQUIRED: 'APPROVAL_REQUIRED',
  SUBTASKS_OPEN: 'SUBTASKS_OPEN',
  APPROVAL_FORBIDDEN: 'APPROVAL_FORBIDDEN',
  /** A phase-only assignee tried to create a task outside the phases they are assigned to. */
  PHASE_CREATE_FORBIDDEN: 'PHASE_CREATE_FORBIDDEN',
  /** A Team Lead / Head tried to assign a task to someone who does not report to them. */
  ASSIGNEE_OUTSIDE_TEAM: 'ASSIGNEE_OUTSIDE_TEAM',
} as const;

export type TaskRestrictionCode =
  (typeof TASK_RESTRICTION_CODES)[keyof typeof TASK_RESTRICTION_CODES];

/** Sent with the project (`task_field_permissions`). */
export interface ITaskFieldPermissionFlags {
  members_cannot_edit_task_fields: boolean;
  require_approval_before_done: boolean;
  parent_done_requires_subtasks_done: boolean;
  /** The current user may change dates, assignees, labels, phase and priority. */
  can_edit_restricted_fields: boolean;
  /** Owner / Admin / Project Manager. */
  can_approve_all_tasks: boolean;
  /** Team Lead / Head / manager: may hold approval rights on some tasks. */
  may_approve_tasks: boolean;
  /** Team Leads and Heads only assign tasks to their own team. */
  leads_assign_own_team_only?: boolean;
  /** The only members the current user may assign (themselves and their team); null when not limited. */
  assignable_team_member_ids?: string[] | null;
}

/** GET /tasks/:id/approval */
export interface ITaskApprovalView {
  task_id: string;
  project_id: string | null;
  approval_state: TaskApprovalState;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  can_team_lead_approve: boolean;
  can_head_approve: boolean;
  is_subtask: boolean;
  open_subtasks: number;
  total_subtasks: number;
  subtasks_must_be_done: boolean;
  approval_required: boolean;
}

export interface ISetTaskApprovalRequest {
  state?: TaskApprovalState;
  mark_done?: boolean;
  status_id?: string | null;
}

export interface ISetTaskApprovalResult {
  approval?: ITaskApprovalView;
  completed?: boolean;
  status_id?: string | null;
  completion_blocker?: 'dependencies' | 'phase_assignee' | null;
  phase_assignee_name?: string | null;
}

/** Socket: TASK_CHANGE_REJECTED */
export interface ITaskChangeRejectedEvent {
  code: TaskRestrictionCode;
  message: string;
  task_id: string | null;
  field: string | null;
  open_subtasks?: number;
  total_subtasks?: number;
}

/** Socket: TASK_APPROVAL_CHANGE */
export interface ITaskApprovalChangeEvent {
  task_id: string;
  project_id: string;
  approval_state: TaskApprovalState;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
}
