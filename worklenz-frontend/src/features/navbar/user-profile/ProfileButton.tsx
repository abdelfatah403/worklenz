import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  CreditCard,
  LogOut,
  Moon,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import MobileAppModal from '@/components/mobile-app/MobileAppModal';
import { useMobileNavVars } from '@/components/mobile-nav/useMobileNavVars';
import { toggleThemeWithTransition } from '@/features/theme/themeSlice';
import { openWhatsNewModal } from '@/features/whats-new/whatsNewSlice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthStatus } from '@/hooks/useAuthStatus';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { useTooltipTheme } from '@/hooks/useTooltipTheme';
import { Badge, Dropdown, Switch, Tooltip } from '@/shared/antd-imports';
import { useProfileRole } from './useProfileRole';
import '../header.css';
import './profile-button.css';

interface ProfileButtonProps {
  isOwnerOrAdmin: boolean;
}

const ProfileButton = ({ isOwnerOrAdmin }: ProfileButtonProps) => {
  const { t } = useTranslation('navbar');
  const { tooltipProps } = useTooltipTheme();
  const vars = useMobileNavVars();
  const user = useAppSelector(state => state.userReducer);
  const isDark = useAppSelector(state => state.themeReducer.mode) === 'dark';
  // Only a release this user hasn't dismissed yet
  const hasNewRelease = useAppSelector(state => !!state.whatsNewReducer.currentRelease);
  const { isLicenseExpired } = useAuthStatus();
  const { trackMixpanelEvent } = useMixpanelTracking();
  const dispatch = useAppDispatch();
  const profileRole = useProfileRole();
  const [mobileModalOpen, setMobileModalOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const close = () => setDropdownOpen(false);

  const link = (to: string, Icon: LucideIcon, label: string, onClick?: () => void) => (
    <Link
      to={to}
      className="header-menu__row"
      onClick={() => {
        close();
        onClick?.();
      }}
    >
      <Icon />
      <span className="header-menu__label">{label}</span>
    </Link>
  );

  const menu = (
    <div className="header-menu" style={vars}>
      <div className="header-menu__account">
        <SingleAvatar
          avatarUrl={user?.avatar_url}
          name={user?.name}
          email={user?.email}
          size={38}
          marginRight={0}
        />
        <span className="header-menu__text">
          <strong title={user?.name}>{user?.name}</strong>
          <small title={user?.email}>{user?.email}</small>
          <small>{profileRole}</small>
        </span>
      </div>
      <hr />
      {link('/worklenz/settings/profile', Settings, t('settings', { defaultValue: 'Settings' }))}
      {isOwnerOrAdmin &&
        link(
          '/worklenz/admin-center/overview',
          ShieldCheck,
          t('adminCenter', { defaultValue: 'Admin Center' })
        )}
      {isOwnerOrAdmin &&
        link(
          '/worklenz/admin-center/billing',
          CreditCard,
          t('billing', { defaultValue: 'Billing' }),
          () =>
            trackMixpanelEvent('billing_profile_dropdown_click', {
              user_type: user?.subscription_type?.toLowerCase(),
              is_owner_or_admin: true,
            })
        )}
      <hr />
      <label className="header-menu__row">
        <Moon />
        <span className="header-menu__label">{t('darkMode', { defaultValue: 'Dark Mode' })}</span>
        <Switch
          size="small"
          checked={isDark}
          onChange={() => toggleThemeWithTransition(dispatch)}
        />
      </label>
      {hasNewRelease && (
        <button
          type="button"
          className="header-menu__row"
          onClick={() => {
            close();
            dispatch(openWhatsNewModal());
          }}
        >
          <Sparkles />
          <span className="header-menu__label">
            {t('whatsNew.tag', { defaultValue: "What's New" })}
          </span>
          <span className="header-menu__dot" />
        </button>
      )}
      {!isLicenseExpired && (
        <button
          type="button"
          className="header-menu__row"
          onClick={() => {
            close();
            setMobileModalOpen(true);
          }}
        >
          <Smartphone />
          <span className="header-menu__label">
            {t('getMobileApp', { defaultValue: 'Get Mobile App' })}
          </span>
        </button>
      )}
      <hr />
      {link('/auth/logging-out', LogOut, t('logOut', { defaultValue: 'Log Out' }))}
    </div>
  );

  const profileLabel = t('profileTooltip', { defaultValue: 'Profile' });

  return (
    <>
      <Dropdown
        popupRender={() => menu}
        placement="bottomRight"
        trigger={['click']}
        open={dropdownOpen}
        onOpenChange={setDropdownOpen}
      >
        <Tooltip title={profileLabel} {...tooltipProps}>
          <button type="button" className="profile-button" aria-label={profileLabel}>
            <Badge dot={hasNewRelease} color="blue" offset={[-4, 28]}>
              <SingleAvatar
                avatarUrl={user?.avatar_url}
                name={user?.name}
                email={user?.email}
                size={32}
                marginRight={0}
              />
            </Badge>
          </button>
        </Tooltip>
      </Dropdown>

      <MobileAppModal open={mobileModalOpen} onClose={() => setMobileModalOpen(false)} />
    </>
  );
};

export default memo(ProfileButton);
