import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navRoutes } from '../navRoutes';
import MobileMenu from './MobileMenu';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  switchTeam: vi.fn(),
  expired: false,
  teams: [] as { id: string; name: string; owner?: boolean; owns_by?: string }[],
}));

vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string }) => o?.defaultValue ?? key,
  }),
}));
vi.mock('@/addons/addon-slots', () => ({ getAddonSlotItems: () => [] }));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({
      userReducer: { name: 'Sam Lee', email: 'sam@example.com' },
      themeReducer: { mode: 'light' },
      whatsNewReducer: { currentRelease: null },
    }),
}));
vi.mock('@/hooks/useAuthStatus', () => ({
  useAuthStatus: () => ({ isLicenseExpired: mocks.expired }),
}));
vi.mock('@/hooks/useMixpanelTracking', () => ({
  useMixpanelTracking: () => ({ trackMixpanelEvent: vi.fn() }),
}));
vi.mock('@/features/admin-center/admin-center.slice', () => ({
  toggleUpgradeModal: () => 'upgrade',
}));
vi.mock('@/features/theme/themeSlice', () => ({ toggleThemeWithTransition: vi.fn() }));
vi.mock('@/features/whats-new/whatsNewSlice', () => ({ openWhatsNewModal: vi.fn() }));
vi.mock('@/components/mobile-app/MobileAppModal', () => ({ default: () => null }));
vi.mock('../trial-badge/TrialDaysBadge', () => ({ TrialDaysBadge: () => null }));
vi.mock('../user-profile/useProfileRole', () => ({ useProfileRole: () => 'Owner' }));
vi.mock('../switch-team/useSwitchTeam', () => ({
  useSwitchTeam: () => ({
    teamName: 'Alpha',
    teams: mocks.teams,
    filteredTeams: mocks.teams,
    searchQuery: '',
    setSearchQuery: vi.fn(),
    isActiveTeam: (id?: string) => id === 'a',
    getRoleLabel: () => 'Member',
    switchTeam: mocks.switchTeam,
  }),
}));

const Path = () => <output>{useLocation().pathname}</output>;
const onClose = vi.fn();

const renderMenu = (props: Partial<React.ComponentProps<typeof MobileMenu>> = {}, at = 'home') =>
  render(
    <MemoryRouter initialEntries={[`/worklenz/${at}`]}>
      <MobileMenu
        open
        onClose={onClose}
        routes={navRoutes}
        isFreePlan={false}
        isOwnerOrAdmin
        showTrial={false}
        {...props}
      />
      <Path />
    </MemoryRouter>
  );
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  mocks.teams = [
    { id: 'a', name: 'Alpha', owner: true },
    { id: 'b', name: 'Beta', owns_by: 'Kim' },
  ];
  mocks.expired = false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('MobileMenu', () => {
  it('marks the section the user is in, on any of its pages', () => {
    renderMenu({}, 'reporting/overview');
    expect(button('reporting').getAttribute('aria-current')).toBe('page');
    expect(button('home').getAttribute('aria-current')).toBeNull();
  });

  it('opens a section and closes', () => {
    renderMenu();
    fireEvent.click(button('projects'));
    expect(screen.getByRole('status').textContent).toBe('/worklenz/projects');
    expect(onClose).toHaveBeenCalled();
  });

  it('asks free-plan users to upgrade instead of opening a paid section', () => {
    renderMenu({ isFreePlan: true });
    fireEvent.click(button('finance'));
    expect(mocks.dispatch).toHaveBeenCalledWith('upgrade');
    expect(screen.getByRole('status').textContent).toBe('/worklenz/home');
  });

  it('keeps Admin Center and Billing to owners and admins', () => {
    renderMenu({ isOwnerOrAdmin: false });
    expect(screen.queryByRole('button', { name: 'Admin Center' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Billing' })).toBeNull();
    expect(button('Settings')).toBeTruthy();
  });

  it('hides the mobile app once the license has expired', () => {
    mocks.expired = true;
    renderMenu();
    expect(screen.queryByRole('button', { name: 'Get Mobile App' })).toBeNull();
  });

  it('switches to another team, but not to the current one', () => {
    renderMenu();
    fireEvent.click(button(/Alpha/));
    fireEvent.click(button(/Beta/));
    expect(mocks.switchTeam).toHaveBeenCalledWith('b');

    mocks.switchTeam.mockClear();
    fireEvent.click(button(/Alpha/));
    fireEvent.click(screen.getAllByRole('button', { name: /Alpha/ })[1]);
    expect(mocks.switchTeam).not.toHaveBeenCalled();
  });

  it('offers no team list to someone with a single team', () => {
    mocks.teams = [{ id: 'a', name: 'Alpha', owner: true }];
    renderMenu();
    expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull();
  });
});
