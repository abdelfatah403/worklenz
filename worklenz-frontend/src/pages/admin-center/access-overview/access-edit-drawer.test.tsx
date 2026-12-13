import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  IAccessOverrideDetails,
  IAccessOverviewMember,
} from '@/types/admin-center/access-overview.types';

const { getProjectAccess, setProjectAccess, resetProjectAccess, searchProjectTasks, searchProjects } = vi.hoisted(
  () => ({
    getProjectAccess: vi.fn(),
    setProjectAccess: vi.fn(),
    resetProjectAccess: vi.fn(),
    searchProjectTasks: vi.fn(),
    searchProjects: vi.fn(),
  })
);

vi.mock('@/api/admin-center/access-overview.api.service', () => ({
  accessOverviewApiService: { getProjectAccess, setProjectAccess, resetProjectAccess, searchProjectTasks, searchProjects },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const count = options?.count;
      const plural = count === 1 ? options?.defaultValue_one : options?.defaultValue_other;
      const template = ((plural ?? options?.defaultValue) as string | undefined) ?? key;
      return template.replace(/{{(\w+)}}/g, (_, name: string) => String(options?.[name] ?? ''));
    },
  }),
}));

vi.mock('@/utils/format-date-time-with-locale', () => ({
  formatDateTimeWithLocale: (value: string) => `formatted ${value}`,
}));

import { AccessEditDrawer } from './access-edit-drawer';

const MEMBER: IAccessOverviewMember = {
  team_member_id: 'tm-hossam',
  user_id: 'u-hossam',
  name: 'Hossam',
  email: 'hossam@example.test',
  avatar_url: null,
  role: 'Team Lead',
  is_admin: false,
  flags: { can_assign_project_team_leads: false, can_create_projects_from_templates: false },
  access_type: 'whole_projects',
  counts: { whole_projects: 1, phase_projects: 0, phases: 0, task_projects: 0 },
  projects: [
    {
      project_id: 'p1',
      project_name: 'Amlak Taiba 15',
      kind: 'team_lead',
      level: 'whole_project',
      phases: [],
      phase_grouping_limited: false,
      tabs: { settings: true, members: true, finance: false, insights: true, files: true },
      override: null,
    },
  ],
};

const task = (id: string, key: string, name: string, phase: string | null) => ({
  id,
  task_key: key,
  name,
  parent_task_id: null,
  phase_id: phase ? `ph-${phase}` : null,
  phase_name: phase,
  phase_color: null,
  status_name: 'To do',
  status_color: null,
});

const details = (overrides: Partial<IAccessOverrideDetails> = {}): IAccessOverrideDetails => ({
  member: {
    team_member_id: 'tm-hossam',
    user_id: 'u-hossam',
    name: 'Hossam',
    email: 'hossam@example.test',
    avatar_url: null,
    role: 'Team Lead',
    is_guest: false,
  },
  project: { id: 'p1', name: 'Amlak Taiba 15', key: 'AT', color_code: null },
  is_project_member: true,
  current: { kind: 'team_lead', level: 'whole_project', phase_ids: [], phase_grouping_limited: false },
  override: null,
  phase_assignees_enabled: true,
  phases: [
    { id: 'ph-design', name: 'Design', color_code: '#4c9aff', granted: false, assigned: true },
    { id: 'ph-3ds', name: '3Ds', color_code: '#36b37e', granted: false, assigned: false },
    { id: 'ph-exterior', name: 'Exterior', color_code: '#ff8b00', granted: false, assigned: false },
  ],
  granted_tasks: [],
  assigned_tasks: [task('t-a1', 'AT-1', 'Facade sketch', 'Design')],
  assigned_task_count: 1,
  ...overrides,
});

const renderDrawer = (projectId: string | null = 'p1') => {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(
    <AccessEditDrawer
      open
      member={MEMBER}
      projectId={projectId}
      existingProjectIds={['p1']}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
  return { onClose, onSaved };
};

const chooseMode = (label: string) => fireEvent.click(screen.getByRole('radio', { name: label }));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('Access Overview > Edit drawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getProjectAccess.mockResolvedValue({ done: true, body: details() });
    setProjectAccess.mockResolvedValue({ done: true, body: details() });
    resetProjectAccess.mockResolvedValue({ done: true, body: details() });
    searchProjectTasks.mockResolvedValue({
      done: true,
      body: { total: 2, data: [task('t-b1', 'AT-3', 'Render 3Ds', '3Ds'), task('t-n1', 'AT-5', 'Misc', null)] },
    });
    searchProjects.mockResolvedValue({
      done: true,
      body: [
        { id: 'p1', name: 'Amlak Taiba 15', key: 'AT', color_code: null },
        { id: 'p2', name: 'The Vie', key: 'TV', color_code: null },
      ],
    });
  });

  it('shows the person, the project and the current access, starting on Automatic', async () => {
    renderDrawer();
    expect(await screen.findByText('Current access')).toBeInTheDocument();
    expect(getProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p1');
    expect(screen.getByText('Hossam')).toBeInTheDocument();
    expect(screen.getAllByText('Amlak Taiba 15').length).toBeGreaterThan(0);
    expect(screen.getByText('Team Lead (whole project)')).toBeInTheDocument();
    expect(screen.getByText('Automatic (from membership)')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Automatic' })).toBeChecked();
    // Nothing to save while still Automatic without an override.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Reset to Automatic' })).not.toBeInTheDocument();
  });

  it('Phases: lists the phases with assignee markers, previews and saves the chosen phases', async () => {
    const { onSaved, onClose } = renderDrawer();
    await screen.findByText('Current access');
    chooseMode('Phases');

    const design = screen.getByRole('checkbox', { name: /Design/ });
    expect(design).toBeChecked();
    expect(design).toBeDisabled();
    expect(screen.getByText('Assignee')).toBeInTheDocument();
    expect(screen.getByTestId('access-preview')).toHaveTextContent('After saving: Hossam will see 1 phase in Amlak Taiba 15');

    fireEvent.click(screen.getByRole('checkbox', { name: /3Ds/ }));
    expect(screen.getByTestId('access-preview')).toHaveTextContent('After saving: Hossam will see 2 phases in Amlak Taiba 15');

    save();
    await waitFor(() =>
      expect(setProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p1', { level: 'phases', phase_ids: ['ph-3ds'] })
    );
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('Phases: cannot save without any phase', async () => {
    getProjectAccess.mockResolvedValue({
      done: true,
      body: details({ phases: details().phases.map(phase => ({ ...phase, assigned: false })) }),
    });
    renderDrawer();
    await screen.findByText('Current access');
    chooseMode('Phases');
    expect(screen.getByText('Choose at least one phase.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('Phases: marks the phase the person owns as "Owner" instead of "Assignee"', async () => {
    getProjectAccess.mockResolvedValue({
      done: true,
      body: details({
        phases: [
          { id: 'ph-design', name: 'Design', color_code: '#4c9aff', granted: false, assigned: true, is_owner: true },
          { id: 'ph-3ds', name: '3Ds', color_code: '#36b37e', granted: false, assigned: true, is_owner: false },
          { id: 'ph-exterior', name: 'Exterior', color_code: '#ff8b00', granted: false, assigned: false },
        ],
      }),
    });
    renderDrawer();
    await screen.findByText('Current access');
    chooseMode('Phases');

    expect(screen.getAllByText('Owner')).toHaveLength(1);
    expect(screen.getAllByText('Assignee')).toHaveLength(1);
    expect(screen.getByRole('checkbox', { name: /Design/ })).toBeDisabled();
  });

  it('Tasks: searches tasks, shows their assigned tasks read-only and saves the chosen tasks', async () => {
    renderDrawer();
    await screen.findByText('Current access');
    chooseMode('Tasks');

    expect(screen.getByText('Already assigned to them (1)')).toBeInTheDocument();
    expect(screen.getByText('Facade sketch')).toBeInTheDocument();
    expect(
      screen.getByText('They always see the tasks they are assigned to. Changing access never changes assignments.')
    ).toBeInTheDocument();

    await waitFor(() => expect(searchProjectTasks).toHaveBeenCalledWith('p1', '', 1, 20));
    const select = screen.getByRole('combobox', { name: 'Search tasks by name or key' });
    fireEvent.mouseDown(select);
    fireEvent.change(select, { target: { value: 'render' } });
    await waitFor(() => expect(searchProjectTasks).toHaveBeenCalledWith('p1', 'render', 1, 20));
    const option = await screen.findByText('Render 3Ds');
    fireEvent.click(option);

    expect(screen.getByTestId('access-preview')).toHaveTextContent(
      'After saving: Hossam will see 1 selected tasks and their 1 assigned tasks in Amlak Taiba 15'
    );
    save();
    await waitFor(() =>
      expect(setProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p1', { level: 'tasks', task_ids: ['t-b1'] })
    );
  });

  it('Tasks: keeps and removes already granted tasks', async () => {
    getProjectAccess.mockResolvedValue({
      done: true,
      body: details({
        override: { level: 'tasks', created_at: '2026-12-12T10:00:00Z', updated_at: '2026-12-12T10:00:00Z', updated_by_name: 'Admin Ann' },
        current: { kind: 'selected_tasks', level: 'tasks', phase_ids: [], phase_grouping_limited: true },
        granted_tasks: [task('t-b1', 'AT-3', 'Render 3Ds', '3Ds'), task('t-n1', 'AT-5', 'Misc', null)],
      }),
    });
    renderDrawer();
    await screen.findByText('Current access');
    expect(screen.getByRole('radio', { name: 'Tasks' })).toBeChecked();
    expect(screen.getByTestId('override-marker')).toHaveTextContent('Set by admin');
    fireEvent.click(screen.getByRole('button', { name: 'Remove AT-5' }));
    save();
    await waitFor(() =>
      expect(setProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p1', { level: 'tasks', task_ids: ['t-b1'] })
    );
  });

  it.each([
    ['Whole project', { level: 'whole_project' }, 'After saving: Hossam will see the whole project Amlak Taiba 15'],
    ['No access', { level: 'none' }, 'After saving: Hossam will not see Amlak Taiba 15 at all'],
  ])('%s: previews and saves the level only', async (label, payload, preview) => {
    renderDrawer();
    await screen.findByText('Current access');
    chooseMode(label);
    expect(screen.getByTestId('access-preview')).toHaveTextContent(preview);
    save();
    await waitFor(() => expect(setProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p1', payload));
  });

  it('Reset to Automatic removes the override after confirmation', async () => {
    getProjectAccess.mockResolvedValue({
      done: true,
      body: details({
        override: { level: 'none', created_at: '2026-12-12T10:00:00Z', updated_at: '2026-12-12T10:00:00Z', updated_by_name: 'Admin Ann' },
        current: { kind: 'no_access', level: null, phase_ids: [], phase_grouping_limited: false },
      }),
    });
    const { onSaved } = renderDrawer();
    await screen.findByText('Current access');
    expect(screen.getByRole('radio', { name: 'No access' })).toBeChecked();
    expect(screen.getAllByText('No access').length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reset to Automatic' }));
    const confirm = await screen.findByRole('tooltip');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(resetProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p1'));
    expect(onSaved).toHaveBeenCalled();
    expect(setProjectAccess).not.toHaveBeenCalled();
  });

  it('choosing Automatic and saving resets an existing override', async () => {
    getProjectAccess.mockResolvedValue({
      done: true,
      body: details({
        override: { level: 'whole_project', created_at: '2026-12-12T10:00:00Z', updated_at: '2026-12-12T10:00:00Z', updated_by_name: null },
      }),
    });
    renderDrawer();
    await screen.findByText('Current access');
    chooseMode('Automatic');
    expect(screen.getByTestId('access-preview')).toHaveTextContent(
      'After saving: access of Hossam to Amlak Taiba 15 comes from their membership'
    );
    save();
    await waitFor(() => expect(resetProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p1'));
  });

  it('"+ Add project": picks a project the person is not listed on, then saves Whole project by default', async () => {
    getProjectAccess.mockResolvedValue({
      done: true,
      body: details({
        project: { id: 'p2', name: 'The Vie', key: 'TV', color_code: null },
        is_project_member: false,
        current: { kind: 'no_access', level: null, phase_ids: [], phase_grouping_limited: false },
      }),
    });
    renderDrawer(null);
    expect(screen.getByText('Add access to a project')).toBeInTheDocument();
    expect(screen.getByText('Choose a project to give access to.')).toBeInTheDocument();
    const picker = screen.getByRole('combobox', { name: 'Choose a project' });
    fireEvent.mouseDown(picker);
    await waitFor(() => expect(searchProjects).toHaveBeenCalled());
    const option = await screen.findByText('The Vie');
    // Projects already on the person's row are left out.
    expect(screen.queryByRole('option', { name: 'Amlak Taiba 15' })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(option);
    });
    await waitFor(() => expect(getProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p2'));
    await screen.findByText('Current access');
    expect(screen.getByRole('radio', { name: 'Whole project' })).toBeChecked();
    save();
    await waitFor(() =>
      expect(setProjectAccess).toHaveBeenCalledWith('tm-hossam', 'p2', { level: 'whole_project' })
    );
  });

  it('shows an error with retry when the access cannot be loaded', async () => {
    getProjectAccess.mockRejectedValueOnce(new Error('boom'));
    renderDrawer();
    expect(await screen.findByText('The access of this person could not be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Current access')).toBeInTheDocument();
  });
});
