import { describe, expect, it } from 'vitest';
import {
  allowedApprovalStates,
  getDoneGate,
  highestApproval,
  ITaskFieldPermissions,
  OPEN_TASK_FIELD_PERMISSIONS,
  toTaskFieldPermissions,
} from './task-restrictions.utils';

const permissions = (overrides: Partial<ITaskFieldPermissions> = {}): ITaskFieldPermissions => ({
  canEditRestrictedFields: false,
  requireApprovalBeforeDone: true,
  parentDoneRequiresSubtasksDone: true,
  canApproveAllTasks: false,
  mayApproveTasks: false,
  ...overrides,
});

describe('toTaskFieldPermissions', () => {
  it('locks nothing when the server sent no flags', () => {
    expect(toTaskFieldPermissions(undefined)).toEqual(OPEN_TASK_FIELD_PERMISSIONS);
    expect(toTaskFieldPermissions(null).canEditRestrictedFields).toBe(true);
  });

  it('maps the flags of a Member and of a manager', () => {
    const flags = {
      members_cannot_edit_task_fields: true,
      require_approval_before_done: true,
      parent_done_requires_subtasks_done: true,
      can_edit_restricted_fields: false,
      can_approve_all_tasks: false,
      may_approve_tasks: false,
    };
    expect(toTaskFieldPermissions(flags)).toEqual(permissions());
    expect(
      toTaskFieldPermissions({ ...flags, can_edit_restricted_fields: true, can_approve_all_tasks: true })
    ).toMatchObject({ canEditRestrictedFields: true, canApproveAllTasks: true, mayApproveTasks: true });
  });
});

describe('getDoneGate', () => {
  const base = { permissions: permissions(), isSubtask: false, isDone: false, approvalState: 'none' as const };

  it('blocks Done until a Team Lead or Head approved', () => {
    expect(getDoneGate(base)).toMatchObject({ blocked: true, reason: 'approval' });
    expect(getDoneGate({ ...base, approvalState: 'pending' }).blocked).toBe(true);
    expect(getDoneGate({ ...base, approvalState: 'rejected' }).blocked).toBe(true);
    expect(getDoneGate({ ...base, approvalState: 'team_lead_approved' }).blocked).toBe(false);
    expect(getDoneGate({ ...base, approvalState: 'head_approved' }).blocked).toBe(false);
  });

  it('checks open subtasks first, with the count', () => {
    expect(
      getDoneGate({ ...base, approvalState: 'head_approved', openSubtasks: 2, totalSubtasks: 5 })
    ).toEqual({ blocked: true, reason: 'subtasks', openSubtasks: 2, totalSubtasks: 5, approveAndComplete: false });
    // An approver cannot approve past open subtasks either.
    expect(getDoneGate({ ...base, openSubtasks: 1, totalSubtasks: 1, canApprove: true })).toMatchObject({
      blocked: true,
      reason: 'subtasks',
      approveAndComplete: false,
    });
    expect(getDoneGate({ ...base, approvalState: 'head_approved', openSubtasks: 0, totalSubtasks: 5 }).blocked).toBe(false);
  });

  it('offers "Approve and mark done" to someone who may approve the task', () => {
    expect(getDoneGate({ ...base, canApprove: true })).toMatchObject({
      blocked: false,
      reason: null,
      approveAndComplete: true,
    });
  });

  it('does not gate subtasks by approval, tasks that are already done, or settings that are off', () => {
    expect(getDoneGate({ ...base, isSubtask: true }).blocked).toBe(false);
    expect(getDoneGate({ ...base, isDone: true, openSubtasks: 3 }).blocked).toBe(false);
    expect(getDoneGate({ ...base, permissions: permissions({ requireApprovalBeforeDone: false }) }).blocked).toBe(false);
    expect(
      getDoneGate({
        ...base,
        approvalState: 'head_approved',
        openSubtasks: 3,
        permissions: permissions({ parentDoneRequiresSubtasksDone: false }),
      }).blocked
    ).toBe(false);
  });
});

describe('approval options', () => {
  const view = (overrides: Record<string, unknown> = {}) => ({
    can_team_lead_approve: false,
    can_head_approve: false,
    approval_state: 'none' as const,
    is_subtask: false,
    ...overrides,
  });

  it('a Member gets no option', () => {
    expect(allowedApprovalStates(view())).toEqual([]);
    expect(allowedApprovalStates(null)).toEqual([]);
    expect(highestApproval(view())).toBeNull();
  });

  it('a Team Lead gives the Team Lead approval, not the Head approval', () => {
    const lead = view({ can_team_lead_approve: true });
    expect(allowedApprovalStates(lead)).toEqual(['pending', 'team_lead_approved', 'rejected']);
    expect(highestApproval(lead)).toBe('team_lead_approved');
    // ...and cannot undo a Head approval.
    expect(allowedApprovalStates(view({ can_team_lead_approve: true, approval_state: 'head_approved' }))).toEqual([]);
  });

  it('a Head gives both', () => {
    const head = view({ can_team_lead_approve: true, can_head_approve: true });
    expect(allowedApprovalStates(head)).toEqual(['pending', 'team_lead_approved', 'head_approved', 'rejected']);
    expect(highestApproval(head)).toBe('head_approved');
    expect(allowedApprovalStates({ ...head, approval_state: 'head_approved' })).toEqual([
      'none',
      'pending',
      'team_lead_approved',
      'rejected',
    ]);
  });

  it('a subtask is approved with the same rights as a parent task', () => {
    expect(allowedApprovalStates(view({ can_head_approve: true, is_subtask: true }))).toEqual([
      'pending',
      'team_lead_approved',
      'head_approved',
      'rejected',
    ]);
    expect(allowedApprovalStates(view({ can_head_approve: false, can_team_lead_approve: false, is_subtask: true }))).toEqual([]);
  });
});
