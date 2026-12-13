import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types/task-management.types';
import type { ITaskFieldPermissionFlags } from '@/types/tasks/task-approval.types';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  emit: vi.fn(),
  getApproval: vi.fn(),
  setApproval: vi.fn(),
  applyTaskApproval: vi.fn(),
  state: {
    projectReducer: { project: { task_field_permissions: undefined as unknown } },
    taskStatusReducer: {
      status: [
        { id: 'todo', name: 'To Do', color_code: '#A9A9A9', is_done: false },
        { id: 'doing', name: 'Doing', color_code: '#3b82f6', is_done: false },
        { id: 'done', name: 'Done', color_code: '#10b981', is_done: true },
      ],
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; open?: number; total?: number }) =>
      (options?.defaultValue ?? key)
        .replace('{{open}}', String(options?.open))
        .replace('{{total}}', String(options?.total)),
  }),
}));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({ socket: { emit: mocks.emit }, connected: true }),
}));
vi.mock('@/features/task-management/task-management.slice', () => ({
  updateTask: vi.fn((task: unknown) => ({ type: 'updateTask', payload: task })),
}));
vi.mock('@/utils/check-task-dependency-status', () => ({
  checkTaskDependencyStatus: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/services/alerts/alertService', () => ({ default: { error: vi.fn() } }));
vi.mock('@/api/tasks/task-approval.api.service', () => ({
  taskApprovalApiService: { getApproval: mocks.getApproval, setApproval: mocks.setApproval },
}));
vi.mock('@/features/task-restrictions/apply-task-approval', () => ({
  applyTaskApproval: mocks.applyTaskApproval,
}));
vi.mock('@/features/task-drawer/task-drawer.slice', () => ({ setTaskApprovalState: vi.fn() }));
vi.mock('@/utils/errorLogger', () => ({ default: { error: vi.fn() } }));

import TaskStatusDropdown from './task-status-dropdown';

const flags = (overrides: Partial<ITaskFieldPermissionFlags> = {}): ITaskFieldPermissionFlags => ({
  members_cannot_edit_task_fields: true,
  require_approval_before_done: true,
  parent_done_requires_subtasks_done: true,
  can_edit_restricted_fields: false,
  can_approve_all_tasks: false,
  may_approve_tasks: false,
  ...overrides,
});

const approvalView = (overrides: Record<string, unknown> = {}) => ({
  done: true,
  body: {
    task_id: 'task-1',
    project_id: 'project-1',
    approval_state: 'none',
    approved_by: null,
    approved_by_name: null,
    approved_at: null,
    can_team_lead_approve: false,
    can_head_approve: false,
    is_subtask: false,
    open_subtasks: 0,
    total_subtasks: 0,
    subtasks_must_be_done: true,
    approval_required: true,
    ...overrides,
  },
});

const openMenu = (task: Partial<Task>) => {
  render(
    <TaskStatusDropdown
      task={{ id: 'task-1', status: 'todo', sub_tasks_count: 0, ...task } as Task}
      projectId="project-1"
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'To Do' }));
};

const option = (name: RegExp) => screen.getByRole('button', { name });

describe('TaskStatusDropdown done gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.projectReducer.project.task_field_permissions = flags();
    mocks.getApproval.mockResolvedValue(approvalView());
  });

  it('disables Done for a Member until the task is approved, and says why', () => {
    openMenu({ approval_state: 'none' });

    const done = option(/^Done/);
    expect(done).toBeDisabled();
    expect(done).toHaveAttribute('title', 'Needs Team Lead or Head approval');
    expect(done).toHaveTextContent('Needs Team Lead or Head approval');
    expect(option(/^Doing/)).toBeEnabled();

    fireEvent.click(done);
    expect(mocks.emit).not.toHaveBeenCalled();
    // A Member with no subtasks needs no lookup: the task itself says it is not approved.
    expect(mocks.getApproval).not.toHaveBeenCalled();
  });

  it('enables Done once the task is Team Lead or Head approved', async () => {
    openMenu({ approval_state: 'team_lead_approved' });

    const done = option(/^Done/);
    expect(done).toBeEnabled();
    fireEvent.click(done);
    await waitFor(() => expect(mocks.emit).toHaveBeenCalledTimes(1));
    expect(JSON.parse(mocks.emit.mock.calls[0][1] as string)).toMatchObject({ task_id: 'task-1', status_id: 'done' });
  });

  it('disables Done on a parent with open subtasks and shows the count, even when approved', async () => {
    mocks.getApproval.mockResolvedValue(
      approvalView({ approval_state: 'head_approved', open_subtasks: 2, total_subtasks: 5 })
    );
    openMenu({ approval_state: 'head_approved', sub_tasks_count: 5 });

    await waitFor(() =>
      expect(option(/^Done/)).toHaveAttribute('title', 'Finish all subtasks first (2 of 5 still open)')
    );
    expect(option(/^Done/)).toBeDisabled();
    expect(mocks.getApproval).toHaveBeenCalledWith('task-1');
  });

  it('offers "Approve and mark done" to a Team Lead who may approve the task', async () => {
    mocks.state.projectReducer.project.task_field_permissions = flags({
      can_edit_restricted_fields: true,
      may_approve_tasks: true,
    });
    mocks.getApproval.mockResolvedValue(approvalView({ can_team_lead_approve: true }));
    mocks.setApproval.mockResolvedValue({
      done: true,
      body: { approval: { approval_state: 'team_lead_approved' }, completed: true, status_id: 'done' },
    });
    openMenu({ approval_state: 'none' });

    await waitFor(() => expect(option(/^Done/)).toHaveTextContent('Approve and mark done'));
    const done = option(/^Done/);
    expect(done).toBeEnabled();

    fireEvent.click(done);
    await waitFor(() =>
      expect(mocks.setApproval).toHaveBeenCalledWith('task-1', { mark_done: true, status_id: 'done' })
    );
    await waitFor(() => expect(mocks.applyTaskApproval).toHaveBeenCalledWith('task-1', 'team_lead_approved'));
    // The server completes the task: no plain status change is sent.
    expect(mocks.emit).not.toHaveBeenCalled();
  });

  it('keeps Done disabled for a Team Lead who may not approve this task', async () => {
    mocks.state.projectReducer.project.task_field_permissions = flags({ may_approve_tasks: true });
    mocks.getApproval.mockResolvedValue(approvalView());
    openMenu({ approval_state: 'none' });

    await waitFor(() => expect(option(/^Done/)).toHaveAttribute('title', 'Needs Team Lead or Head approval'));
    expect(option(/^Done/)).toBeDisabled();
  });

  it('does not gate subtasks by approval, or anything when the settings are off', () => {
    openMenu({ approval_state: 'none', parent_task_id: 'parent-1' });
    expect(option(/^Done/)).toBeEnabled();
  });

  it('leaves Done alone when both settings are off', () => {
    mocks.state.projectReducer.project.task_field_permissions = flags({
      require_approval_before_done: false,
      parent_done_requires_subtasks_done: false,
    });
    openMenu({ approval_state: 'none', sub_tasks_count: 3 });
    expect(option(/^Done/)).toBeEnabled();
    expect(mocks.getApproval).not.toHaveBeenCalled();
  });
});
