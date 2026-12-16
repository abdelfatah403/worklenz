import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, Menu, Search } from 'lucide-react';
import NotificationButton from '@/components/navbar/notifications/notifications-drawer/notification/notification-button';
import { useMobileNavVars } from '@/components/mobile-nav/useMobileNavVars';
import GlobalSearchButton from '../global-search/GlobalSearchButton';
import QuickActionButton from '../quick-actions/QuickActionButton';
import type { NavRoutesType } from '../navRoutes';
import MobileMenu from './MobileMenu';
import './mobile-header.css';

interface MobileHeaderProps {
  /** Off on tablets, which have room for New as a drop-down. */
  isPhone: boolean;
  /** The sections this user may see. */
  routes: NavRoutesType[];
  isFreePlan: boolean;
  isOwnerOrAdmin: boolean;
  canInviteMembers: boolean;
  isInviteRestricted: boolean;
  isGuest: boolean;
  showTrial: boolean;
}

/** Phones and tablets: what sits to the right of the logo. */
const MobileHeader: React.FC<MobileHeaderProps> = ({
  isPhone,
  routes,
  isFreePlan,
  isOwnerOrAdmin,
  canInviteMembers,
  isInviteRestricted,
  isGuest,
  showTrial,
}) => {
  const { t } = useTranslation('mobile-nav');
  const vars = useMobileNavVars();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="mobile-header" style={vars}>
      <GlobalSearchButton icon={<Search />} />
      <NotificationButton icon={<Bell />} />
      <QuickActionButton
        asSheet={isPhone}
        canInviteMembers={canInviteMembers}
        isInviteRestricted={isInviteRestricted}
        isGuest={isGuest}
      />
      <button
        type="button"
        className="navbar-icon-hover"
        aria-label={t('menu', { defaultValue: 'Menu' })}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(true)}
      >
        <Menu />
      </button>
      <MobileMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        routes={routes}
        isFreePlan={isFreePlan}
        isOwnerOrAdmin={isOwnerOrAdmin}
        showTrial={showTrial}
      />
    </div>
  );
};

export default MobileHeader;
