import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom';
import type { ILocalSession } from '@/types/auth/local-session.types';
import type { IAccessOverview, IAccessOverviewMember } from '@/types/admin-center/access-overview.types';
import { createAuthService } from '@/services/auth/auth.service';

const { getOverview, getProjectAccess, startViewAs, mockSession } = vi.hoisted(() => ({
  getOverview: vi.fn(),
  getProjectAccess: vi.fn(),
  startViewAs: vi.fn(),
  mockSession: { current: null as ILocalSession | null },
}));

vi.mock('@/api/admin-center/access-overview.api.service', () => ({
  accessOverviewApiService: {
    getOverview,
    getProjectAccess,
    searchProjects: vi.fn().mockResolvedValue({ done: true, body: [] }),
    searchProjectTasks: vi.fn().mockResolvedValue({ done: true, body: { total: 0, data: [] } }),
  },
}));

vi.mock('@/utils/view-as', () => ({ startViewAs }));

vi.mock('@/utils/session-helper', () => ({
  getUserSession: () => mockSession.current,
  hasSession: () => mockSession.current !== null,
  setSession: vi.fn(),
  deleteSession: vi.fn(),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => createAuthService(vi.fn()),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const template = (options?.defaultValue as string | undefined) ?? key;
      return template.replace(/{{(\w+)}}/g, (_, name: string) => String(options?.[name] ?? ''));
    },
  }),
}));

vi.mock('@/layouts/AdminCenterLayout', async () => {
  const { Outlet } = await import('react-router-dom');
  return { default: () => <Outlet /> };
});

vi.mock('@/utils/format-date-time-with-locale', () => ({
  formatDateTimeWithLocale: (value: string) => `formatted ${value}`,
}));

import AccessOverviewPage from './access-overview-page';
import AdminCenterSidebar from '@/pages/admin-center/sidebar/sidebar';
import adminCenterRoutes from '@/app/routes/admin-center-routes';

const member = (overrides: Partial<IAccessOverviewMember>): IAccessOverviewMember => ({
  team_member_id: 'tm-x',
  user_id: 'u-x',
  name: 'X',
  email: 'x@example.test',
  avatar_url: null,
  role: 'Member',
  is_admin: false,
  flags: { can_assign_project_team_leads: false, can_create_projects_from_templates: false },
  access_type: 'none',
  counts: { whole_projects: 0, phase_projects: 0, phases: 0, task_projects: 0 },
  projects: [],
  ...overrides,
});

const TABS = { settings: false, members: false, finance: false, insights: false, files: true };

const OVERVIEW: IAccessOverview = {
  generated_at: '2026-12-12T10:00:00.000Z',
  team_id: 'team',
  total_projects: 3,
  members: [
    member({ team_member_id: 'tm-admin', name: 'Admin Ann', role: 'Admin', is_admin: true, access_type: 'all_projects' }),
    member({
      team_member_id: 'tm-lead',
      name: 'Lead Lina',
      role: 'Team Lead',
      access_type: 'whole_projects',
      counts: { whole_projects: 1, phase_projects: 0, phases: 0, task_projects: 0 },
      flags: { can_assign_project_team_leads: true, can_create_projects_from_templates: true },
      projects: [
        { project_id: 'p1', project_name: 'Amlak Taiba 15', kind: 'team_lead', level: 'whole_project', phases: [], phase_grouping_limited: true, tabs: { ...TABS, settings: true } },
      ],
    }),
    member({
      team_member_id: 'tm-phase',
      name: 'Phase Pia',
      access_type: 'phases',
      counts: { whole_projects: 0, phase_projects: 1, phases: 2, task_projects: 0 },
      projects: [
        { project_id: 'p2', project_name: 'Project X', kind: 'phase_only', level: 'phases', phases: [{ id: 'a', name: 'Design' }, { id: 'b', name: '3Ds' }], phase_grouping_limited: false, tabs: TABS },
      ],
    }),
    member({
      team_member_id: 'tm-mixed',
      name: 'Mixed Max',
      access_type: 'mixed',
      counts: { whole_projects: 1, phase_projects: 0, phases: 0, task_projects: 1 },
      projects: [
        { project_id: 'p1', project_name: 'Amlak Taiba 15', kind: 'member_whole_project', level: 'whole_project', phases: [], phase_grouping_limited: false, tabs: TABS },
        { project_id: 'p3', project_name: 'Project Y', kind: 'member_assigned_tasks', level: 'tasks', phases: [], phase_grouping_limited: false, tabs: TABS },
      ],
    }),
    member({
      team_member_id: 'tm-hossam',
      name: 'Hossam Set',
      access_type: 'tasks',
      counts: { whole_projects: 0, phase_projects: 0, phases: 0, task_projects: 1 },
      projects: [
        {
          project_id: 'p1',
          project_name: 'Amlak Taiba 15',
          kind: 'selected_tasks',
          level: 'tasks',
          phases: [],
          phase_grouping_limited: true,
          tabs: TABS,
          override: { level: 'tasks', updated_at: '2026-12-12T09:00:00.000Z', updated_by_name: 'Admin Ann', granted_task_count: 3 },
        },
        {
          project_id: 'p2',
          project_name: 'Project X',
          kind: 'no_access',
          level: null,
          phases: [],
          phase_grouping_limited: false,
          tabs: TABS,
          override: { level: 'none', updated_at: '2026-12-12T09:00:00.000Z', updated_by_name: 'Admin Ann', granted_task_count: 0 },
        },
      ],
    }),
  ],
};

const signInAs = (session: Partial<ILocalSession>) => {
  mockSession.current = { id: 'u1', name: 'QA', email: 'qa@example.test', ...session } as ILocalSession;
};

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('Access Overview page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOverview.mockResolvedValue({ done: true, body: OVERVIEW });
    startViewAs.mockResolvedValue(true);
    signInAs({ owner: false, role_name: 'Admin', is_admin: true, team_member_id: 'tm-admin' });
  });

  it('renders one row per person with their access type and what they see', async () => {
    render(<AccessOverviewPage />);
    expect(await screen.findByText('Lead Lina')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(OVERVIEW.members.length + 1);

    const admin = rowOf('Admin Ann');
    expect(within(admin).getAllByText('All projects (Admin)').length).toBeGreaterThan(0);

    const lead = rowOf('Lead Lina');
    expect(within(lead).getByText('Amlak Taiba 15')).toBeInTheDocument();
    expect(within(lead).getByText(/Team Lead \(whole project\)/)).toBeInTheDocument();
    expect(within(lead).getByText('Can assign Team Leads')).toBeInTheDocument();
    expect(within(lead).getByText('Can manage: Settings')).toBeInTheDocument();

    const phase = rowOf('Phase Pia');
    expect(within(phase).getByText(/Phase only: Design, 3Ds/)).toBeInTheDocument();
    expect(within(phase).getByText('Phases: 2')).toBeInTheDocument();

    const mixed = rowOf('Mixed Max');
    expect(within(mixed).getByText('Mixed')).toBeInTheDocument();
    expect(within(mixed).getByText(/only their assigned tasks/)).toBeInTheDocument();
    expect(within(mixed).getByText('Whole projects: 1 · Tasks in projects: 1')).toBeInTheDocument();

    expect(screen.getByText('Last updated: formatted 2026-12-12T10:00:00.000Z')).toBeInTheDocument();
  });

  it('marks each level with an icon and a text label, and shows the legend', async () => {
    const { container } = render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    expect(container.querySelector('[data-level="whole_project"]')?.textContent).toBe('Whole project');
    expect(container.querySelector('[data-level="phases"] .anticon')).not.toBeNull();
    expect(container.querySelector('[data-level="tasks"]')?.textContent).toBe('Tasks');
    expect(container.querySelector('[data-access-type="mixed"] .anticon')).not.toBeNull();
    expect(screen.getByText('different levels in different projects')).toBeInTheDocument();
  });

  it('searches by person, project or phase name', async () => {
    render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    fireEvent.change(screen.getByPlaceholderText('Search people, projects or phases'), { target: { value: '3ds' } });
    await waitFor(() => expect(screen.queryByText('Lead Lina')).not.toBeInTheDocument());
    expect(screen.getByText('Phase Pia')).toBeInTheDocument();
    expect(screen.queryByText('Mixed Max')).not.toBeInTheDocument();
  });

  it('filters by role and by access type', async () => {
    const { filterAccessOverviewMembers, DEFAULT_FILTERS } = await import('./access-overview-filters');
    const byRole = filterAccessOverviewMembers(OVERVIEW.members, { ...DEFAULT_FILTERS, role: 'Team Lead' });
    expect(byRole.map(m => m.name)).toEqual(['Lead Lina']);
    const mixed = filterAccessOverviewMembers(OVERVIEW.members, { ...DEFAULT_FILTERS, accessType: 'mixed' });
    expect(mixed.map(m => m.name)).toEqual(['Mixed Max']);
    const phases = filterAccessOverviewMembers(OVERVIEW.members, { ...DEFAULT_FILTERS, accessType: 'phases' });
    expect(phases.map(m => m.name)).toEqual(['Phase Pia']);
  });

  it('refreshes from the server', async () => {
    render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => expect(getOverview).toHaveBeenCalledTimes(2));
  });

  it('starts View as for a member and disables it for yourself', async () => {
    render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    expect(within(rowOf('Admin Ann')).getByRole('button', { name: /View Worklenz as Admin Ann/ })).toBeDisabled();
    fireEvent.click(within(rowOf('Phase Pia')).getByRole('button', { name: /View Worklenz as Phase Pia/ }));
    await waitFor(() => expect(startViewAs).toHaveBeenCalledWith('tm-phase'));
  });

  it('marks lines set by an admin ("Set by admin") and leaves automatic lines unmarked', async () => {
    render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    const hossam = rowOf('Hossam Set');
    expect(within(hossam).getAllByTestId('override-marker')).toHaveLength(2);
    expect(within(hossam).getByText(/Selected tasks \(3\) and their assigned tasks/)).toBeInTheDocument();
    expect(within(hossam).getByText(/— No access/)).toBeInTheDocument();
    expect(within(rowOf('Lead Lina')).queryByTestId('override-marker')).not.toBeInTheDocument();
  });

  it('filters "Overridden only"', async () => {
    render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Overridden only' }));
    await waitFor(() => expect(screen.queryByText('Lead Lina')).not.toBeInTheDocument());
    expect(screen.getByText('Hossam Set')).toBeInTheDocument();
    const { filterAccessOverviewMembers, DEFAULT_FILTERS } = await import('./access-overview-filters');
    expect(
      filterAccessOverviewMembers(OVERVIEW.members, { ...DEFAULT_FILTERS, overriddenOnly: true }).map(m => m.name)
    ).toEqual(['Hossam Set']);
  });

  it('opens the Edit drawer from a project line and "+ Add project", never for an admin', async () => {
    getProjectAccess.mockReturnValue(new Promise(() => undefined));
    render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    const admin = rowOf('Admin Ann');
    expect(within(admin).getByText('All projects (Admin — full access)')).toBeInTheDocument();
    expect(within(admin).queryByRole('button', { name: /Edit access/ })).not.toBeInTheDocument();
    expect(within(admin).queryByRole('button', { name: /Add access to a project/ })).not.toBeInTheDocument();

    fireEvent.click(within(rowOf('Lead Lina')).getByRole('button', { name: 'Edit access to Amlak Taiba 15' }));
    await waitFor(() => expect(getProjectAccess).toHaveBeenCalledWith('tm-lead', 'p1'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Edit access');
  });

  it('"+ Add project" opens the drawer with a project picker', async () => {
    render(<AccessOverviewPage />);
    await screen.findByText('Lead Lina');
    fireEvent.click(within(rowOf('Phase Pia')).getByRole('button', { name: 'Add access to a project for Phase Pia' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Add access to a project')).toBeInTheDocument();
    expect(within(dialog).getByText('Choose a project to give access to.')).toBeInTheDocument();
    expect(getProjectAccess).not.toHaveBeenCalled();
  });

  it('shows an error state with retry', async () => {
    getOverview.mockRejectedValueOnce(new Error('boom'));
    render(<AccessOverviewPage />);
    expect(await screen.findByText('The access overview could not be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Lead Lina')).toBeInTheDocument();
  });
});

describe('Access Overview is admin-only in the UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOverview.mockResolvedValue({ done: true, body: OVERVIEW });
  });

  const renderRoute = () => {
    const router = createMemoryRouter(
      [
        { path: '/worklenz', children: adminCenterRoutes },
        { path: '/worklenz/unauthorized', element: <div>unauthorized-page</div> },
      ],
      { initialEntries: ['/worklenz/admin-center/access-overview'] }
    );
    render(<RouterProvider router={router} />);
  };

  it.each([
    ['owner', { owner: true, role_name: 'Owner', is_admin: true }],
    ['admin', { owner: false, role_name: 'Admin', is_admin: true }],
  ])('shows the menu item and the page to an %s', async (_label, session) => {
    signInAs(session);
    render(
      <MemoryRouter initialEntries={['/worklenz/admin-center/overview']}>
        <AdminCenterSidebar />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Access Overview' })).toBeInTheDocument();
    renderRoute();
    expect(await screen.findByText('Lead Lina')).toBeInTheDocument();
  });

  it.each([
    ['member', { owner: false, role_name: 'Member', is_admin: false }],
    ['team lead', { owner: false, role_name: 'Team Lead', is_admin: false }],
  ])('hides the menu item from a %s and redirects the URL', async (_label, session) => {
    signInAs(session);
    render(
      <MemoryRouter initialEntries={['/worklenz/admin-center/overview']}>
        <AdminCenterSidebar />
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: 'Access Overview' })).not.toBeInTheDocument();
    renderRoute();
    expect(await screen.findByText('unauthorized-page')).toBeInTheDocument();
    expect(getOverview).not.toHaveBeenCalled();
  });
});
