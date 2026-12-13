import { ReactNode, useEffect } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ILocalSession } from '@/types/auth/local-session.types';
import { canAssignProjectTeamLeads } from '@/utils/team-lead-assign-access';
import { ProjectSettingsModal } from './ProjectSettingsModal';

const PROJECT_ID = '00000000-0000-4000-8000-000000000020';

const testState = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  permissions: {
    settings: false,
    statuses: false,
    phases: false,
    customColumns: false,
    members: { add: false, removeMember: false, changeMemberRole: false },
    tasks: true,
    saveAsTemplate: false,
    finance: false,
    archive: false,
    delete: false,
    move: false,
    assignPm: false,
    insights: false,
    files: true,
    updates: true,
    docs: true,
    roadmap: true,
    workload: true,
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
}));
vi.mock('@/utils/errorLogger', () => ({ default: { error: vi.fn() } }));
vi.mock('@/api/api-client', () => ({ refreshCsrfToken: vi.fn().mockResolvedValue('token') }));
vi.mock('@/addons/addon-slots', () => ({ getAddonSlotItems: () => [] }));
vi.mock('@/lib/project/software-project', () => ({ isSoftwareProjectType: () => false }));

vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      projectDrawerReducer: {
        projectId: PROJECT_ID,
        projectLoading: false,
        project: { id: PROJECT_ID, name: 'Sample project' },
      },
      projectSettingsModalReducer: { isOpen: true },
      clientReducer: { clients: { data: [{ id: 'c1' }] } },
      projectStatusesReducer: { projectStatuses: [{ id: 's1', is_default: true }] },
      projectHealthReducer: { projectHealths: [{ id: 'h1', is_default: true }] },
      projectCategoriesReducer: { projectCategories: [{ id: 'cat1' }] },
      projectPriorityReducer: { priorities: [{ id: 'pr1', name: 'Medium' }] },
    }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => {
    const session = testState.session as ILocalSession | null;
    const isOwnerOrAdmin = Boolean(session?.owner || session?.is_admin);
    return {
      getCurrentSession: () => session,
      isOwnerOrAdmin: () => isOwnerOrAdmin,
      canAssignProjectTeamLeads: () => canAssignProjectTeamLeads(session),
      role: session?.role_name ?? 'Member',
    };
  },
}));
vi.mock('@/hooks/useProjectPermissions', () => ({
  default: () => ({ permissions: testState.permissions, isProjectManager: false, financeAccess: false }),
}));

vi.mock('./hooks/useDeliveryConfidence', () => ({
  useDeliveryConfidence: () => ({ savedConfidenceRef: { current: null }, confidenceLoadedRef: { current: false } }),
}));
vi.mock('./hooks/useProjectSettingsSubmit', () => ({
  useProjectSettingsSubmit: () => ({ handleFormSubmit: vi.fn(), isSaving: false }),
}));
vi.mock('./hooks/useProjectDeletion', () => ({
  useProjectDeletion: () => ({ handleDeleteProject: vi.fn(), isDeletingProject: false }),
}));
vi.mock('./hooks/useProjectDateSync', () => ({
  useProjectDateSync: () => ({
    handleStartDateChange: vi.fn(),
    handleEndDateChange: vi.fn(),
    disabledStartDate: () => false,
    disabledEndDate: () => false,
  }),
}));

vi.mock('./sections/statuses-settings-section', () => ({ default: () => null }));
vi.mock('./sections/phases-settings-section', () => ({ default: () => null }));
vi.mock('./sections/phase-owners-settings-section', () => ({ default: () => null }));
vi.mock('./sections/custom-columns-settings-section', () => ({ default: () => null }));
vi.mock('./sections/integrations-settings-section', () => ({ default: () => null }));
vi.mock('./sections/task-export-settings-section', () => ({ default: () => null }));
vi.mock('./sections/danger-zone-section', () => ({ default: () => null }));
vi.mock('./sections/privacy-settings-section', () => ({ default: () => null }));
vi.mock('./sections/GeneralSettingsSection', () => ({ default: () => null }));
vi.mock('./sections/AdvancedSettingsSection', () => ({ default: () => null }));
vi.mock('./sections/BudgetSettingsSection', () => ({ default: () => null }));
vi.mock('./components/ProjectSettingsHeader', () => ({ default: () => null }));
vi.mock('./components/ProjectSettingsFooter', () => ({ default: () => null }));
vi.mock('./components/ProjectAuditInfo', () => ({ default: () => null }));
vi.mock('../software-project-settings-modal/software-project-settings-modal', () => ({
  SoftwareProjectSettingsModal: () => null,
}));
vi.mock('@/components/team-lead-assignments/project-team-leads-section', () => ({
  ProjectTeamLeadsSection: () => null,
}));

vi.mock('@/features/settings/client/clientSlice', () => ({ fetchClients: vi.fn() }));
vi.mock('@/features/projects/lookups/projectCategories/projectCategoriesSlice', () => ({
  fetchProjectCategories: vi.fn(),
}));
vi.mock('@/features/projects/lookups/projectHealth/projectHealthSlice', () => ({ fetchProjectHealth: vi.fn() }));
vi.mock('@/features/projects/lookups/projectStatuses/projectStatusesSlice', () => ({
  fetchProjectStatuses: vi.fn(),
}));
vi.mock('@/features/projects/priority/projectPrioritySlice', () => ({ fetchProjectPriorities: vi.fn() }));
vi.mock('@/features/project/project-drawer.slice', () => ({
  fetchProjectData: vi.fn(),
  setProjectData: vi.fn(),
  setProjectId: vi.fn(),
}));
vi.mock('@/features/project/project-settings-modal.slice', () => ({ closeProjectSettingsModal: vi.fn() }));
vi.mock('@/features/admin-center/admin-center.slice', () => ({ toggleUpgradeModal: vi.fn() }));

interface FakeModalProps {
  open?: boolean;
  children?: ReactNode;
  afterOpenChange?: (open: boolean) => void;
}

// The real antd Modal reports "opened" after its animation; the fake reports it on mount.
vi.mock('@/shared/antd-imports', async importOriginal => {
  const actual = await importOriginal<typeof import('@/shared/antd-imports')>();
  const FakeModal = ({ open, children, afterOpenChange }: FakeModalProps) => {
    useEffect(() => {
      if (open) afterOpenChange?.(true);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);
    return open ? <div role="dialog">{children}</div> : null;
  };
  return { ...actual, Modal: FakeModal };
});

const sidebar = async () => {
  const nav = await screen.findByRole('navigation', { name: 'Project Settings' });
  // The sidebar is rendered once the project has loaded into the form.
  await waitFor(() => expect(within(nav).getByText('General')).toBeTruthy());
  return within(nav);
};

describe('Project Settings: Team Leads tab', () => {
  beforeEach(() => {
    testState.session = null;
  });
  afterEach(() => cleanup());

  it('is shown to a member who holds the exception flag, without the admin-only Project Privacy tab', async () => {
    testState.session = { role_name: 'Member', can_assign_project_team_leads: true };
    render(<ProjectSettingsModal onClose={vi.fn()} />);

    const nav = await sidebar();
    expect(nav.getByText('Team Leads')).toBeTruthy();
    expect(nav.queryByText('Project Privacy')).toBeNull();
    expect(nav.queryByText('Budget Settings')).toBeNull();
  });

  it('is hidden from a member without the flag', async () => {
    testState.session = { role_name: 'Member', can_assign_project_team_leads: false };
    render(<ProjectSettingsModal onClose={vi.fn()} />);

    const nav = await sidebar();
    expect(nav.queryByText('Team Leads')).toBeNull();
  });

  it('is hidden from a Team Lead without the flag', async () => {
    testState.session = { role_name: 'Team Lead' };
    render(<ProjectSettingsModal onClose={vi.fn()} />);

    const nav = await sidebar();
    expect(nav.queryByText('Team Leads')).toBeNull();
  });

  it('is still shown to an Admin, together with Project Privacy', async () => {
    testState.session = { role_name: 'Admin', is_admin: true };
    render(<ProjectSettingsModal onClose={vi.fn()} />);

    const nav = await sidebar();
    expect(nav.getByText('Team Leads')).toBeTruthy();
    expect(nav.getByText('Project Privacy')).toBeTruthy();
  });
});
