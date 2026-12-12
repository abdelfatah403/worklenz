import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PhaseAssigneeSelector from './PhaseAssigneeSelector';
import { IPhaseAssigneeCandidate, ITaskPhase } from '@/types/tasks/taskPhase.types';

const state = vi.hoisted(() => ({
  dispatch: vi.fn(),
  getAssigneeCandidates: vi.fn(),
  updateDefaultAssignee: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));
vi.mock('@/api/taskAttributes/phases/phases.api.service', () => ({
  phasesApiService: {
    getAssigneeCandidates: state.getAssigneeCandidates,
    updateDefaultAssignee: state.updateDefaultAssignee,
  },
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => state.dispatch }));
vi.mock('@/hooks/useAuthStatus', () => ({ useAuthStatus: () => ({ isAdmin: false }) }));
vi.mock('@/hooks/useIsProjectManager', () => ({ default: () => false }));
vi.mock('@/features/projects/singleProject/phase/phases.slice', () => ({
  fetchPhasesByProjectId: (projectId: string) => ({ type: 'phases/fetch', payload: projectId }),
}));
vi.mock('@/features/projects/singleProject/members/projectMembersSlice', () => ({
  setIsFromAssigner: (value: boolean) => ({ type: 'members/fromAssigner', payload: value }),
  toggleProjectMemberDrawer: () => ({ type: 'members/toggleDrawer' }),
}));
vi.mock('@/components', () => ({
  Avatar: ({ name }: { name: string }) => <span data-testid="avatar" data-name={name} />,
  Checkbox: ({
    checked,
    onChange,
    disabled,
  }: {
    checked: boolean;
    onChange: () => void;
    disabled?: boolean;
  }) => <input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} />,
}));
vi.mock('@/shared/antd-imports', () => ({ UserAddOutlined: () => null }));

const PROJECT_ID = 'project-1';

const phase: ITaskPhase = {
  id: 'phase-1',
  name: 'Design',
  color_code: '#fbc84c',
  sort_index: 1,
  default_assignee_ids: [],
};

const candidate = (overrides: Partial<IPhaseAssigneeCandidate>): IPhaseAssigneeCandidate => ({
  id: 'tm-x',
  name: 'Someone',
  email: 'someone@example.com',
  avatar_url: null,
  role_name: 'Member',
  pending_invitation: false,
  is_project_member: true,
  ...overrides,
});

const renderSelector = () =>
  render(
    <PhaseAssigneeSelector
      phase={phase}
      projectId={PROJECT_ID}
      isOpen
      onClose={vi.fn()}
    />
  );

describe('PhaseAssigneeSelector', () => {
  beforeEach(() => {
    state.dispatch.mockReset();
    state.getAssigneeCandidates.mockReset();
    state.updateDefaultAssignee.mockReset();
  });

  it('lists every team member returned for the project, not only project members', async () => {
    state.getAssigneeCandidates.mockResolvedValue({
      done: true,
      body: [
        candidate({ id: 'tm-member', name: 'Mona Member', is_project_member: true }),
        candidate({ id: 'tm-lead', name: 'Tara Lead', role_name: 'Team Lead', is_project_member: false }),
      ],
    });

    renderSelector();

    expect(await screen.findByText('Mona Member')).toBeInTheDocument();
    expect(screen.getByText('Tara Lead')).toBeInTheDocument();
    expect(state.getAssigneeCandidates).toHaveBeenCalledWith(PROJECT_ID);
    // Only the non-member is marked as phase-only
    const tags = screen.getAllByText('Phase only');
    expect(tags).toHaveLength(1);
    expect(tags[0]).toHaveAttribute(
      'title',
      'Not a project member. They will see only the phases they are assigned to.'
    );
  });

  it('assigns a team member who is not a project member to the phase', async () => {
    state.getAssigneeCandidates.mockResolvedValue({
      done: true,
      body: [candidate({ id: 'tm-lead', name: 'Tara Lead', is_project_member: false })],
    });
    state.updateDefaultAssignee.mockResolvedValue({ done: true, body: {} });

    renderSelector();
    fireEvent.click(await screen.findByText('Tara Lead'));

    await waitFor(() =>
      expect(state.updateDefaultAssignee).toHaveBeenCalledWith('phase-1', PROJECT_ID, ['tm-lead'])
    );
    expect(state.dispatch).toHaveBeenCalledWith({ type: 'phases/fetch', payload: PROJECT_ID });
  });

  it('filters by name or email', async () => {
    state.getAssigneeCandidates.mockResolvedValue({
      done: true,
      body: [
        candidate({ id: 'tm-1', name: 'Mona Member', email: 'mona@example.com' }),
        candidate({ id: 'tm-2', name: 'Tara Lead', email: 'tara@example.com' }),
      ],
    });

    renderSelector();
    await screen.findByText('Mona Member');
    fireEvent.change(screen.getByPlaceholderText('Search members...'), {
      target: { value: 'tara@' },
    });

    expect(screen.queryByText('Mona Member')).not.toBeInTheDocument();
    expect(screen.getByText('Tara Lead')).toBeInTheDocument();
  });

  it('shows an error with a retry when the members cannot be loaded', async () => {
    state.getAssigneeCandidates
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ done: true, body: [candidate({ name: 'Mona Member' })] });

    renderSelector();

    expect(await screen.findByText('Could not load members')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Retry'));
    expect(await screen.findByText('Mona Member')).toBeInTheDocument();
  });
});
