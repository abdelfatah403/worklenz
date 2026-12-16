import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Building2,
  CalendarRange,
  ChartNoAxesCombined,
  ChevronsUpDown,
  CreditCard,
  Crown,
  FolderKanban,
  House,
  LayoutGrid,
  LogOut,
  Moon,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import CustomAvatar from '@/components/CustomAvatar';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import MobileAppModal from '@/components/mobile-app/MobileAppModal';
import { useMobileNavVars } from '@/components/mobile-nav/useMobileNavVars';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { toggleThemeWithTransition } from '@/features/theme/themeSlice';
import { openWhatsNewModal } from '@/features/whats-new/whatsNewSlice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthStatus } from '@/hooks/useAuthStatus';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { Drawer, Switch } from '@/shared/antd-imports';
import { isRouteGatedForFreePlan, type NavRoutesType } from '../navRoutes';
import TeamList from '../switch-team/TeamList';
import { useSwitchTeam } from '../switch-team/useSwitchTeam';
import { TrialDaysBadge } from '../trial-badge/TrialDaysBadge';
import { useProfileRole } from '../user-profile/useProfileRole';
import '@/components/mobile-nav/mobile-nav.css';

// Keyed by NavRoutesType['name']; sections added by addons get the fallback.
const SECTION_ICONS: Record<string, LucideIcon> = {
  home: House,
  projects: FolderKanban,
  planner: CalendarRange,
  'client-portal': Building2,
  finance: Wallet,
  reporting: ChartNoAxesCombined,
  'my-team-reports': Users,
};

/** The first part of a path inside the app: "/worklenz/reporting/analytics" is "reporting". */
const sectionOf = (path: string) => path.split('/worklenz/')[1]?.split('/')[0];

interface MobileMenuProps {
  open: boolean;
  onClose: () => void;
  routes: NavRoutesType[];
  isFreePlan: boolean;
  isOwnerOrAdmin: boolean;
  showTrial: boolean;
}

/** Phones and tablets: the team, the app's sections and the account in one menu from the right. */
const MobileMenu: React.FC<MobileMenuProps> = ({
  open,
  onClose,
  routes,
  isFreePlan,
  isOwnerOrAdmin,
  showTrial,
}) => {
  const { t } = useTranslation('navbar');
  const { t: tMobile } = useTranslation('mobile-nav');
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const vars = useMobileNavVars();
  const { trackMixpanelEvent } = useMixpanelTracking();
  const { isLicenseExpired } = useAuthStatus();
  const user = useAppSelector(state => state.userReducer);
  const isDark = useAppSelector(state => state.themeReducer.mode) === 'dark';
  // Only a release this user hasn't dismissed yet
  const hasNewRelease = useAppSelector(state => !!state.whatsNewReducer.currentRelease);
  const role = useProfileRole();
  const team = useSwitchTeam();
  const [teamsOpen, setTeamsOpen] = useState(false);
  const [appModalOpen, setAppModalOpen] = useState(false);

  const activeTeam = team.teams.find(item => team.isActiveTeam(item.id));
  const canSwitchTeam = team.teams.length > 1;
  const section = sectionOf(location.pathname);
  const onBilling = location.pathname.endsWith('/admin-center/billing');

  const close = () => {
    setTeamsOpen(false);
    team.setSearchQuery('');
    onClose();
  };
  const go = (path: string) => {
    close();
    navigate(path);
  };

  const row = (
    key: string,
    Icon: LucideIcon,
    label: string,
    onClick: () => void,
    { active = false, locked = false, isNew = false } = {}
  ) => (
    <button
      key={key}
      type="button"
      className={`mobile-nav-sheet__row${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <Icon />
      <span className="mobile-nav-sheet__label">{label}</span>
      {locked && <Crown className="mobile-nav-sheet__crown" />}
      {isNew && <span className="header-menu__dot" />}
    </button>
  );

  const currentTeam = (
    <>
      <CustomAvatar
        avatarName={team.teamName || ''}
        avatarUrl={activeTeam?.logo_url || undefined}
        size={34}
      />
      <span className="header-menu__text">
        <strong>{team.teamName}</strong>
        <small>{role}</small>
      </span>
    </>
  );

  return (
    <>
      <Drawer
        open={open}
        placement="right"
        width="min(320px, 88vw)"
        closable={false}
        rootClassName="mobile-menu"
        styles={{ body: { padding: 0 } }}
        onClose={close}
      >
        <div className="mobile-menu__panel" style={vars}>
          <div className="mobile-menu__top">
            {canSwitchTeam ? (
              <button
                type="button"
                className="mobile-menu__team"
                aria-expanded={teamsOpen}
                onClick={() => setTeamsOpen(value => !value)}
              >
                {currentTeam}
                <ChevronsUpDown size={18} />
              </button>
            ) : (
              <div className="mobile-menu__team">{currentTeam}</div>
            )}
            <button
              type="button"
              className="mobile-nav-sheet__close"
              aria-label={tMobile('close', { defaultValue: 'Close' })}
              onClick={close}
            >
              <X size={20} />
            </button>
          </div>

          <div className="mobile-menu__scroll">
            {teamsOpen && canSwitchTeam ? (
              <TeamList team={team} rowClassName="mobile-nav-sheet__row" onDone={close} />
            ) : (
              <>
                {showTrial && (
                  <div className="mobile-menu__trial" onClick={close}>
                    <TrialDaysBadge />
                  </div>
                )}
                <nav aria-label={tMobile('menu', { defaultValue: 'Menu' })}>
                  {routes.map(route => {
                    const locked = isRouteGatedForFreePlan(route, isFreePlan);
                    return row(
                      route.name,
                      SECTION_ICONS[route.name] ?? LayoutGrid,
                      t(route.name),
                      () => {
                        if (!locked) return go(route.path);
                        close();
                        dispatch(toggleUpgradeModal());
                      },
                      { active: sectionOf(route.path) === section, locked }
                    );
                  })}
                </nav>
                <hr />
                {row(
                  'settings',
                  Settings,
                  t('settings', { defaultValue: 'Settings' }),
                  () => go('/worklenz/settings/profile'),
                  { active: section === 'settings' }
                )}
                {isOwnerOrAdmin &&
                  row(
                    'admin-center',
                    ShieldCheck,
                    t('adminCenter', { defaultValue: 'Admin Center' }),
                    () => go('/worklenz/admin-center/overview'),
                    { active: section === 'admin-center' && !onBilling }
                  )}
                {isOwnerOrAdmin &&
                  row(
                    'billing',
                    CreditCard,
                    t('billing', { defaultValue: 'Billing' }),
                    () => {
                      trackMixpanelEvent('billing_profile_dropdown_click', {
                        user_type: user?.subscription_type?.toLowerCase(),
                        is_owner_or_admin: true,
                      });
                      go('/worklenz/admin-center/billing');
                    },
                    { active: onBilling }
                  )}
                {hasNewRelease &&
                  row(
                    'whats-new',
                    Sparkles,
                    t('whatsNew.tag', { defaultValue: "What's New" }),
                    () => {
                      close();
                      dispatch(openWhatsNewModal());
                    },
                    { isNew: true }
                  )}
                {!isLicenseExpired &&
                  row(
                    'mobile-app',
                    Smartphone,
                    t('getMobileApp', { defaultValue: 'Get Mobile App' }),
                    () => {
                      close();
                      setAppModalOpen(true);
                    }
                  )}
                <label className="mobile-nav-sheet__row">
                  <Moon />
                  <span className="mobile-nav-sheet__label">
                    {t('darkMode', { defaultValue: 'Dark Mode' })}
                  </span>
                  <Switch checked={isDark} onChange={() => toggleThemeWithTransition(dispatch)} />
                </label>
              </>
            )}
          </div>

          <div className="mobile-menu__account">
            <SingleAvatar
              avatarUrl={user?.avatar_url}
              name={user?.name}
              email={user?.email}
              size={36}
              marginRight={0}
            />
            <span className="header-menu__text">
              <strong>{user?.name}</strong>
              <small>{user?.email}</small>
            </span>
            <button
              type="button"
              className="mobile-nav-sheet__close"
              aria-label={t('logOut', { defaultValue: 'Log Out' })}
              onClick={() => go('/auth/logging-out')}
            >
              <LogOut size={20} />
            </button>
          </div>
        </div>
      </Drawer>

      <MobileAppModal open={appModalOpen} onClose={() => setAppModalOpen(false)} />
    </>
  );
};

export default MobileMenu;
