import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ITaskFieldPermissionFlags } from '@/types/tasks/task-approval.types';

const mocks = vi.hoisted(() => ({
  getApproval: vi.fn(),
  setApproval: vi.fn(),
  applyTaskApproval: vi.fn(),
  state: { projectReducer: { project: { task_field_permissions: undefined as unknown } } },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/api/tasks/task-approval.api.service', () => ({
  taskApprovalApiService: { getApproval: mocks.getApproval, setApproval: mocks.setApproval },
}));
vi.mock('@/features/task-restrictions/apply-task-approval', () => ({
  applyTaskApproval: mocks.applyTaskApproval,
}));
vi.mock('@/features/task-drawer/task-drawer.slice', () => ({ setTaskApprovalState: vi.fn() }));
vi.mock('@/services/alerts/alertService', () => ({
  default: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@/utils/errorLogger', () => ({ default: { error: vi.fn() } }));

import { TaskApprovalControl } from './TaskApprovalControl';
import { FieldLock } from './FieldLock';

const flags = (overrides: Partial<ITaskFieldPermissionFlags> = {}): ITaskFieldPermissionFlags => ({
  members_cannot_edit_task_fields: true,
  require_approval_before_done: true,
  parent_done_requires_subtasks_done: true,
  can_edit_restricted_fields: false,
  can_approve_all_tasks: false,
  may_approve_tasks: false,
  ...overrides,
});

const view = (overrides: Record<string, unknown> = {}) => ({
  done: true,
  body: {
    task_id: 'task-1',
    project_id: 'project-1',
    approval_state: 'none',
    approved_by: null,
    approved_by_name: null,
    approved_at: null,
    can_team_lead_approve: true,
    can_head_approve: false,
    is_subtask: false,
    open_subtasks: 0,
    total_subtasks: 0,
    subtasks_must_be_done: true,
    approval_required: true,
    ...overrides,
  },
});

describe('TaskApprovalControl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.projectReducer.project.task_field_permissions = flags();
  });

  it('is a read-only tag for a Member: no button, no menu', () => {
    render(<TaskApprovalControl taskId="task-1" approvalState="pending" />);

    expect(screen.getByTestId('task-approval-readonly')).toHaveTextContent('Pending approval');
    expect(screen.queryByRole('button')).toBeNull();
    expect(mocks.getApproval).not.toHaveBeenCalled();
  });

  it('shows every state with its own label', () => {
    const { rerender } = render(<TaskApprovalControl taskId="task-1" approvalState="none" />);
    expect(screen.getByText('Not approved')).toBeInTheDocument();
    rerender(<TaskApprovalControl taskId="task-1" approvalState="team_lead_approved" />);
    expect(screen.getByText('Team Lead approved')).toBeInTheDocument();
    rerender(<TaskApprovalControl taskId="task-1" approvalState="head_approved" />);
    expect(screen.getByText('Head approved')).toBeInTheDocument();
    rerender(<TaskApprovalControl taskId="task-1" approvalState="rejected" />);
    expect(screen.getByText('Rejected')).toBeInTheDocument();
  });

  it('gives a Team Lead the approval menu with "Approve and mark done"', async () => {
    mocks.state.projectReducer.project.task_field_permissions = flags({
      can_edit_restricted_fields: true,
      may_approve_tasks: true,
    });
    mocks.getApproval.mockResolvedValue(view());
    mocks.setApproval.mockResolvedValue({
      done: true,
      body: { approval: { approval_state: 'team_lead_approved' }, completed: true, status_id: 'done' },
    });
    const onCompleted = vi.fn();
    render(<TaskApprovalControl taskId="task-1" approvalState="none" onCompleted={onCompleted} />);

    fireEvent.click(screen.getByTestId('task-approval-trigger'));
    const markDone = await screen.findByText('Approve and mark done');
    expect(await screen.findByText('Team Lead approved')).toBeInTheDocument();
    // A Team Lead cannot give the Head approval.
    expect(screen.queryByText('Head approved')).toBeNull();

    fireEvent.click(markDone);
    await waitFor(() =>
      expect(mocks.setApproval).toHaveBeenCalledWith('task-1', { state: 'team_lead_approved', mark_done: true })
    );
    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith('done'));
    expect(mocks.applyTaskApproval).toHaveBeenCalledWith('task-1', 'team_lead_approved');
  });

  it('tells a Team Lead who has no right on this task', async () => {
    mocks.state.projectReducer.project.task_field_permissions = flags({ may_approve_tasks: true });
    mocks.getApproval.mockResolvedValue(view({ can_team_lead_approve: false }));
    render(<TaskApprovalControl taskId="task-1" approvalState="none" />);

    fireEvent.click(screen.getByTestId('task-approval-trigger'));
    expect(await screen.findByText('You cannot change the approval of this task')).toBeInTheDocument();
    expect(screen.queryByText('Approve and mark done')).toBeNull();
  });

  it('stays read-only when disabled, whatever the role', () => {
    mocks.state.projectReducer.project.task_field_permissions = flags({ may_approve_tasks: true });
    render(<TaskApprovalControl taskId="task-1" approvalState="none" disabled />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('FieldLock', () => {
  it('makes the field unreachable for a Member and keeps it for everyone else', () => {
    const { rerender, container } = render(
      <FieldLock isLocked>
        <button type="button">Due date</button>
      </FieldLock>
    );
    const locked = container.querySelector('[data-field-locked="true"]');
    expect(locked).not.toBeNull();
    expect(locked).toHaveAttribute('aria-disabled', 'true');
    expect(locked?.querySelector('[inert]')).not.toBeNull();

    rerender(
      <FieldLock isLocked={false}>
        <button type="button">Due date</button>
      </FieldLock>
    );
    expect(container.querySelector('[data-field-locked="true"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Due date' })).toBeEnabled();
  });
});
