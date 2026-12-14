import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import UpdateMemberDrawer from '../update-member-drawer';

const MEMBER_ID = '00000000-0000-4000-8000-000000000030';
const SWITCH_LABEL = 'Can assign Team Leads to projects';

const mocks = vi.hoisted(() => ({
  session: {} as Record<string, unknown>,
  getById: vi.fn(),
  update: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
}));
vi.mock('@/utils/errorLogger', () => ({ default: { error: vi.fn() } }));
vi.mock('@/i18n', () => ({ default: { language: 'en' } }));

vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ memberReducer: { isUpdateMemberDrawerOpen: true } }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => mocks.session }),
}));
vi.mock('@/hooks/useOrganizationPermission', () => ({
  useOrganizationPermission: () => ({ hasPermission: false, isLoading: false }),
}));

vi.mock('@/api/team-members/teamMembers.api.service', () => ({
  teamMembersApiService: {
    getById: mocks.getById,
    update: mocks.update,
    get: vi.fn().mockResolvedValue({ done: true, body: { data: [] } }),
    updateMemberName: vi.fn().mockResolvedValue({ done: true }),
    resendInvitation: vi.fn(),
  },
}));
vi.mock('@/api/settings/job-titles/job-titles.api.service', () => ({
  jobTitlesApiService: { getJobTitles: vi.fn().mockResolvedValue({ done: true, body: { data: [], total: 0 } }) },
}));
vi.mock('@/api/settings/departments/departments.api.service', () => ({
  departmentsApiService: { getDepartments: vi.fn().mockResolvedValue({ done: true, body: { data: [] } }) },
}));
vi.mock('@/api/settings/practices/practices.api.service', () => ({
  practicesApiService: { getPractices: vi.fn().mockResolvedValue({ done: true, body: { data: [] } }) },
}));
vi.mock('@/api/team-management/team-management.api.service', () => ({
  teamManagementApiService: { assignManager: vi.fn(), removeManagerAssignment: vi.fn() },
}));
vi.mock('@/api/auth/auth.api.service', () => ({
  authApiService: { verify: vi.fn().mockResolvedValue({ authenticated: false }) },
}));
vi.mock('@/utils/session-helper', () => ({ setSession: vi.fn() }));
vi.mock('@/features/user/userSlice', () => ({ setUser: vi.fn() }));
vi.mock('@/features/settings/member/memberSlice', () => ({ toggleUpdateMemberDrawer: vi.fn() }));
vi.mock('@/components/team-lead-assignments/team-lead-projects-field', () => ({
  TeamLeadProjectsField: () => null,
}));
vi.mock('@/components/common/create-job-title-modal/CreateJobTitleModal', () => ({ default: () => null }));
vi.mock('../role-permissions-popover', () => ({ RolePermissionsPopover: () => null }));

const ADMIN_SESSION = { email: 'admin@example.test', team_member_id: 'tm-admin', role_name: 'Admin', is_admin: true };

const loadMember = (member: Record<string, unknown>) =>
  mocks.getById.mockResolvedValue({
    done: true,
    body: { id: MEMBER_ID, name: 'Sample Member', email: 'member@example.test', role_name: 'Member', ...member },
  });

const renderDrawer = () => render(<UpdateMemberDrawer selectedMemberId={MEMBER_ID} />);

const findSwitch = () => screen.findByRole('switch', { name: SWITCH_LABEL });

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

describe('Member drawer: "Can assign Team Leads to projects" switch', () => {
  beforeEach(() => {
    mocks.session = { ...ADMIN_SESSION };
    mocks.getById.mockReset();
    mocks.update.mockReset().mockResolvedValue({ done: true });
  });
  afterEach(() => cleanup());

  it('is off for a member without the flag and sends true once the admin turns it on', async () => {
    loadMember({ can_assign_project_team_leads: false });
    renderDrawer();

    const toggle = await findSwitch();
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
    save();

    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    const [id, body] = mocks.update.mock.calls[0];
    expect(id).toBe(MEMBER_ID);
    expect(body).toMatchObject({ role_name: 'Member', can_assign_project_team_leads: true });
  });

  it('shows the saved flag and sends false once the admin turns it off', async () => {
    loadMember({ can_assign_project_team_leads: true });
    renderDrawer();

    const toggle = await findSwitch();
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
    save();

    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toMatchObject({ can_assign_project_team_leads: false });
  });

  it('is offered for a Team Lead too', async () => {
    loadMember({ role_name: 'Team Lead' });
    renderDrawer();

    expect(await findSwitch()).toBeTruthy();
  });

  it('is not offered for an Admin target, who already has the right', async () => {
    loadMember({ role_name: 'Admin', is_admin: true });
    renderDrawer();

    await screen.findByRole('button', { name: 'Save Changes' });
    await waitFor(() => expect(mocks.getById).toHaveBeenCalled());
    await screen.findByDisplayValue('Sample Member');
    expect(screen.queryByRole('switch', { name: SWITCH_LABEL })).toBeNull();
  });

  it('is not offered to a non-admin editing their own record', async () => {
    mocks.session = { email: 'member@example.test', team_member_id: MEMBER_ID, role_name: 'Member' };
    loadMember({ job_title: 'Designer' });
    renderDrawer();

    await screen.findByDisplayValue('Sample Member');
    expect(screen.queryByRole('switch', { name: SWITCH_LABEL })).toBeNull();
  });
});

const TASK_CREATOR_LABEL = 'Can create tasks and subtasks';
const findTaskCreatorSwitch = () => screen.findByRole('switch', { name: TASK_CREATOR_LABEL });

describe('Member drawer: "Can create tasks and subtasks" switch', () => {
  beforeEach(() => {
    mocks.session = { ...ADMIN_SESSION };
    mocks.getById.mockReset();
    mocks.update.mockReset().mockResolvedValue({ done: true });
  });
  afterEach(() => cleanup());

  it('is off by default and sends true once the admin turns it on', async () => {
    loadMember({ can_create_tasks: false });
    renderDrawer();

    const toggle = await findTaskCreatorSwitch();
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
    save();

    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toMatchObject({ role_name: 'Member', can_create_tasks: true });
  });

  it('shows the saved flag and sends false once the admin turns it off', async () => {
    loadMember({ can_create_tasks: true });
    renderDrawer();

    const toggle = await findTaskCreatorSwitch();
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
    save();

    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toMatchObject({ can_create_tasks: false });
  });

  it('is not offered to a non-admin editing their own record', async () => {
    mocks.session = { email: 'member@example.test', team_member_id: MEMBER_ID, role_name: 'Member' };
    loadMember({ job_title: 'Designer' });
    renderDrawer();

    await screen.findByDisplayValue('Sample Member');
    expect(screen.queryByRole('switch', { name: TASK_CREATOR_LABEL })).toBeNull();
  });
});
