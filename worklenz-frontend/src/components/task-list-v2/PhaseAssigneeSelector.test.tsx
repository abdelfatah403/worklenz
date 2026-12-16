import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PhaseAssigneeSelector from './PhaseAssigneeSelector';
import { IPhaseAssigneeCandidate, ITaskPhase } from '@/types/tasks/taskPhase.types';

const state = vi.hoisted(() => ({
  dispatch: vi.fn(),
  getAssigneeCandidates: vi.fn(),
  updateDefaultAssignee: vi.fn(),
  updatePhaseOwner: vi.fn(),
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
    updatePhaseOwner: state.updatePhaseOwner,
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
vi.mock('@/shared/antd-imports', () => ({
  UserAddOutlined: () => null,
  CrownFilled: () => <span data-testid="crown-filled" />,
  CrownOutlined: () => <span data-testid="crown-outlined" />,
}));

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

const renderSelector = (overrides: Partial<ITaskPhase> = {}, canSetOwner = true) =>
  render(
    <PhaseAssigneeSelector
      phase={{ ...phase, ...overrides }}
      projectId={PROJECT_ID}
      isOpen
      onClose={vi.fn()}
      canSetOwner={canSetOwner}
    />
  );

const threeCandidates = [
  candidate({ id: 'tm-ana', name: 'Ana Adel' }),
  candidate({ id: 'tm-ben', name: 'Ben Bakr' }),
  candidate({ id: 'tm-cara', name: 'Cara Camal' }),
];

const rowNames = () =>
  screen.getAllByTestId(/^phase-assignee-row-/).map(row => row.getAttribute('data-testid'));

describe('PhaseAssigneeSelector', () => {
  beforeEach(() => {
    state.dispatch.mockReset();
    state.getAssigneeCandidates.mockReset();
    state.updateDefaultAssignee.mockReset();
    state.updatePhaseOwner.mockReset();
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

  describe('phase owner', () => {
    beforeEach(() => {
      state.getAssigneeCandidates.mockResolvedValue({ done: true, body: threeCandidates });
      state.updatePhaseOwner.mockResolvedValue({ done: true, body: {} });
      state.updateDefaultAssignee.mockResolvedValue({ done: true, body: {} });
    });

    it('offers "Set as owner" only on the selected assignees and nobody is the owner by default', async () => {
      renderSelector({ default_assignee_ids: ['tm-ana', 'tm-ben'] });
      await screen.findByText('Ana Adel');

      expect(screen.getAllByRole('button', { name: 'Set as owner' })).toHaveLength(2);
      expect(screen.queryByTestId('phase-owner-tag')).not.toBeInTheDocument();
      // Cara is not on the phase: no owner action on her row.
      const cara = screen.getByTestId('phase-assignee-row-tm-cara');
      expect(cara.querySelector('button')).toBeNull();
    });

    it('sets any assignee as an owner (not the first one) and refreshes the phases', async () => {
      renderSelector({ default_assignee_ids: ['tm-ana', 'tm-ben'] });
      await screen.findByText('Ben Bakr');

      const benRow = screen.getByTestId('phase-assignee-row-tm-ben');
      fireEvent.click(benRow.querySelector('button') as HTMLButtonElement);

      await waitFor(() =>
        expect(state.updatePhaseOwner).toHaveBeenCalledWith('phase-1', PROJECT_ID, ['tm-ben'])
      );
      expect(state.dispatch).toHaveBeenCalledWith({ type: 'phases/fetch', payload: PROJECT_ID });
      // Setting the owner never changes who is assigned to the phase.
      expect(state.updateDefaultAssignee).not.toHaveBeenCalled();
      // Only one toggle is on, and the owner carries the Owner tag.
      expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1);
      expect(benRow).toContainElement(screen.getByTestId('phase-owner-tag'));
      expect(screen.getByTestId('phase-owner-tag')).toHaveTextContent('Owner');
    });

    it('lists the owner first with an Owner tag, and adds a second owner without taking the first one off', async () => {
      renderSelector({
        default_assignee_ids: ['tm-ana', 'tm-ben'],
        owner_team_member_id: 'tm-ben',
      });
      await screen.findByText('Ben Bakr');

      expect(rowNames()).toEqual([
        'phase-assignee-row-tm-ben',
        'phase-assignee-row-tm-ana',
        'phase-assignee-row-tm-cara',
      ]);
      expect(screen.getByTestId('phase-assignee-row-tm-ben')).toContainElement(
        screen.getByTestId('phase-owner-tag')
      );
      expect(screen.getByRole('button', { name: 'Remove as owner' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );

      fireEvent.click(screen.getByRole('button', { name: 'Set as owner' }));
      await waitFor(() =>
        expect(state.updatePhaseOwner).toHaveBeenCalledWith('phase-1', PROJECT_ID, ['tm-ben', 'tm-ana'])
      );
      // Both are owners now, each with its own Owner tag.
      expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(2);
      expect(screen.getByTestId('phase-assignee-row-tm-ana')).toContainElement(
        within(screen.getByTestId('phase-assignee-row-tm-ana')).getByTestId('phase-owner-tag')
      );
      expect(screen.getAllByTestId('phase-owner-tag')).toHaveLength(2);
    });

    it('clears the ownership when the current owner is clicked again', async () => {
      renderSelector({
        default_assignee_ids: ['tm-ana', 'tm-ben'],
        default_assignees: [
          { id: 'tm-ben', name: 'Ben Bakr', is_owner: true },
          { id: 'tm-ana', name: 'Ana Adel', is_owner: false },
        ],
      });
      await screen.findByText('Ben Bakr');

      fireEvent.click(screen.getByRole('button', { name: 'Remove as owner' }));

      await waitFor(() =>
        expect(state.updatePhaseOwner).toHaveBeenCalledWith('phase-1', PROJECT_ID, [])
      );
      expect(screen.queryByTestId('phase-owner-tag')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { pressed: true })).not.toBeInTheDocument();
    });

    it('drops the Owner tag when the owner is unchecked, without making anyone else the owner', async () => {
      renderSelector({
        default_assignee_ids: ['tm-ben', 'tm-ana'],
        owner_team_member_id: 'tm-ben',
      });
      await screen.findByText('Ben Bakr');

      fireEvent.click(screen.getByText('Ben Bakr'));

      await waitFor(() =>
        expect(state.updateDefaultAssignee).toHaveBeenCalledWith('phase-1', PROJECT_ID, ['tm-ana'])
      );
      expect(screen.queryByTestId('phase-owner-tag')).not.toBeInTheDocument();
      expect(state.updatePhaseOwner).not.toHaveBeenCalled();
    });

    it('puts the previous owner back when saving fails', async () => {
      state.updatePhaseOwner.mockRejectedValueOnce(new Error('network'));
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      renderSelector({
        default_assignee_ids: ['tm-ana', 'tm-ben'],
        owner_team_member_id: 'tm-ben',
      });
      await screen.findByText('Ana Adel');

      fireEvent.click(screen.getByRole('button', { name: 'Set as owner' }));

      await waitFor(() => expect(state.updatePhaseOwner).toHaveBeenCalled());
      await waitFor(() =>
        expect(screen.getByTestId('phase-assignee-row-tm-ben')).toContainElement(
          screen.getByTestId('phase-owner-tag')
        )
      );
      consoleError.mockRestore();
    });

    it('is read-only without the permission: the owner is shown but cannot be changed', async () => {
      renderSelector(
        { default_assignee_ids: ['tm-ana', 'tm-ben'], owner_team_member_id: 'tm-ben' },
        false
      );
      await screen.findByText('Ben Bakr');

      expect(screen.getByTestId('phase-owner-tag')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Set as owner' })).not.toBeInTheDocument();
      const ownerMarker = screen.getByRole('button', { name: 'Remove as owner' });
      expect(ownerMarker).toBeDisabled();
      fireEvent.click(ownerMarker);
      expect(state.updatePhaseOwner).not.toHaveBeenCalled();
    });
  });
});
