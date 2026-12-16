import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PhaseOwnersSettingsSection from './phase-owners-settings-section';
import { IPhaseAssigneeCandidate, ITaskPhase } from '@/types/tasks/taskPhase.types';

const PROJECT_ID = 'project-1';

const state = vi.hoisted(() => ({
  phaseAssigneesEnabled: true,
  phaseList: [] as unknown[],
  candidates: [] as unknown[],
  candidatesEnabled: [] as boolean[],
  dispatched: [] as Array<{ type: string; payload?: unknown }>,
  ownerResult: 'ok' as 'ok' | 'fail',
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options: { defaultValue: string; phase?: string; name?: string }) =>
      options.defaultValue
        .replace('{{phase}}', options.phase ?? '')
        .replace('{{name}}', options.name ?? ''),
  }),
}));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (root: object) => unknown) =>
    selector({
      themeReducer: { mode: 'light' },
      projectDrawerReducer: {
        project: { id: 'project-1', phase_assignees_enabled: state.phaseAssigneesEnabled },
      },
      phaseReducer: { phaseList: state.phaseList, loadingPhases: false, loadedProjectId: 'project-1' },
    }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => (action: { type: string; payload?: unknown }) => {
    state.dispatched.push(action);
    return {
      unwrap: () =>
        action.type === 'phase/updatePhaseOwner' && state.ownerResult === 'fail'
          ? Promise.reject(new Error('refused'))
          : Promise.resolve({ done: true }),
    };
  },
}));
vi.mock('@/features/projects/singleProject/phase/phases.slice', () => ({
  fetchPhasesByProjectId: (projectId: string) => ({ type: 'phase/fetch', payload: projectId }),
  updatePhaseOwner: (payload: unknown) => ({ type: 'phase/updatePhaseOwner', payload }),
}));
vi.mock('@/hooks/usePhaseAssigneeCandidates', () => ({
  usePhaseAssigneeCandidates: (_projectId: string, isEnabled: boolean) => {
    state.candidatesEnabled.push(isEnabled);
    return { candidates: state.candidates, isLoading: false, hasError: false, reload: () => undefined };
  },
}));

const phase = (overrides: Partial<ITaskPhase>): ITaskPhase => ({
  id: 'phase-x',
  name: 'Phase',
  color_code: '#4c9aff',
  sort_index: 1,
  default_assignee_ids: [],
  default_assignees: [],
  owner_team_member_id: null,
  owner_team_member_ids: [],
  ...overrides,
});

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

const DESIGN = phase({
  id: 'ph-design',
  name: 'Design',
  default_assignee_ids: ['tm-ben', 'tm-ana'],
  default_assignees: [
    { id: 'tm-ben', name: 'Ben Bakr', is_owner: true },
    { id: 'tm-ana', name: 'Ana Adel', is_owner: false },
  ],
  owner_team_member_id: 'tm-ben',
  owner_team_member_ids: ['tm-ben'],
});
const BUILD = phase({
  id: 'ph-build',
  name: 'Build',
  default_assignee_ids: ['tm-ana', 'tm-cara'],
  default_assignees: [
    { id: 'tm-ana', name: 'Ana Adel' },
    { id: 'tm-cara', name: 'Cara Camal' },
  ],
});
const HANDOVER = phase({ id: 'ph-handover', name: 'Handover' });

const renderSection = (canManage = true, algorithm = theme.defaultAlgorithm) =>
  render(
    <ConfigProvider theme={{ algorithm }}>
      <PhaseOwnersSettingsSection projectId={PROJECT_ID} canManage={canManage} />
    </ConfigProvider>
  );

const rowOf = (phaseName: string) => screen.getByText(phaseName).closest('tr') as HTMLElement;
const ownerUpdates = () =>
  state.dispatched.filter(action => action.type === 'phase/updatePhaseOwner').map(action => action.payload);

const choose = async (phaseName: string, optionText: string) => {
  const select = screen.getByRole('combobox', { name: `Owner of ${phaseName}` });
  fireEvent.mouseDown(select);
  const options = await screen.findAllByText(optionText, { selector: '.ant-select-item-option-content, .ant-select-item-option-content *' });
  fireEvent.click(options[options.length - 1]);
};

afterEach(cleanup);
beforeEach(() => {
  state.phaseAssigneesEnabled = true;
  state.phaseList = [DESIGN, BUILD, HANDOVER];
  state.candidates = [
    candidate({ id: 'tm-ana', name: 'Ana Adel' }),
    candidate({ id: 'tm-ben', name: 'Ben Bakr' }),
    candidate({ id: 'tm-cara', name: 'Cara Camal' }),
    candidate({ id: 'tm-dina', name: 'Dina Darwish', is_project_member: false }),
    candidate({ id: 'tm-pending', name: 'Pending Person', pending_invitation: true }),
  ];
  state.candidatesEnabled = [];
  state.dispatched = [];
  state.ownerResult = 'ok';
});

describe.each([
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
])('Phase owners settings in %s theme', (_mode, algorithm) => {
  it('lists every phase with its assignees, the owners first, and the current owners selected', () => {
    renderSection(true, algorithm);

    expect(state.dispatched).toContainEqual({ type: 'phase/fetch', payload: PROJECT_ID });
    const design = rowOf('Design');
    expect(
      within(design)
        .getAllByTestId(/^phase-(owner|assignee)-avatar$/)
        .map(node => node.getAttribute('aria-label'))
    ).toEqual(['Ben Bakr — Phase owner', 'Ana Adel']);
    expect(within(design).getByTestId('phase-owner-badge')).toBeInTheDocument();
    expect(within(design).getByText('Ben Bakr')).toBeInTheDocument();

    // No owner is picked automatically for a phase that has assignees.
    const build = rowOf('Build');
    expect(within(build).queryByTestId('phase-owner-badge')).not.toBeInTheDocument();
    expect(within(build).getByText('Choose a person')).toBeInTheDocument();

    expect(within(rowOf('Handover')).getByText('No assignees yet')).toBeInTheDocument();
  });
});

describe('Phase owners settings', () => {
  it('saves the chosen person as an owner of that phase only', async () => {
    renderSection();

    await choose('Build', 'Cara Camal');

    await waitFor(() =>
      expect(ownerUpdates()).toEqual([
        { phaseId: 'ph-build', projectId: PROJECT_ID, ownerTeamMemberIds: ['tm-cara'] },
      ])
    );
  });

  it('adds a second owner to a phase without taking the first one off', async () => {
    renderSection();

    await choose('Design', 'Ana Adel');

    await waitFor(() =>
      expect(ownerUpdates()).toEqual([
        { phaseId: 'ph-design', projectId: PROJECT_ID, ownerTeamMemberIds: ['tm-ben', 'tm-ana'] },
      ])
    );
  });

  it('takes an owner off by removing them from the select', async () => {
    renderSection();

    fireEvent.click(
      rowOf('Design').querySelector('.ant-select-selection-item-remove') as HTMLElement
    );

    await waitFor(() =>
      expect(ownerUpdates()).toEqual([
        { phaseId: 'ph-design', projectId: PROJECT_ID, ownerTeamMemberIds: [] },
      ])
    );
  });

  it('a phase without assignees: picks any eligible person, who is added to the phase and made owner', async () => {
    renderSection();

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Owner of Handover' }));
    // Everyone eligible can be chosen, whether or not they are in the project yet; pending invitations cannot.
    expect(await screen.findByText('Dina Darwish')).toBeInTheDocument();
    expect(screen.queryByText('Pending Person')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Dina Darwish'));

    await waitFor(() =>
      expect(ownerUpdates()).toEqual([
        { phaseId: 'ph-handover', projectId: PROJECT_ID, ownerTeamMemberIds: ['tm-dina'] },
      ])
    );
  });

  it('is read-only without the phases permission: owners are shown, nothing can be changed', () => {
    renderSection(false);

    expect(
      screen.getByText('Only people who can manage the phases of this project can change phase owners.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(rowOf('Design')).getByText('Ben Bakr')).toBeInTheDocument();
    expect(within(rowOf('Build')).getByText('No owner')).toBeInTheDocument();
    // The candidates endpoint needs the same permission: it is not called.
    expect(state.candidatesEnabled.every(isEnabled => isEnabled === false)).toBe(true);
    expect(ownerUpdates()).toEqual([]);
  });

  it('explains that phase assignees must be on first', () => {
    state.phaseAssigneesEnabled = false;
    renderSection();

    expect(screen.getByText('Phase assignees are turned off')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows an empty state for a project without phases', () => {
    state.phaseList = [];
    renderSection();

    expect(
      screen.getByText('This project has no phases yet. Add phases in the Phases section first.')
    ).toBeInTheDocument();
  });
});
