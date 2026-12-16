import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  NavItem,
  ResolvedNavState,
  SurfaceKey,
} from '@/features/navigation/nav-registry.types';
import type { MobileNavItem } from './mobile-nav.types';
import { getNavItemIcon, MOBILE_NAV_CONFIG } from './mobile-nav-config';
import MobileBottomNav from './MobileBottomNav';

interface RailBottomNavProps {
  surfaceKey: Exclude<SurfaceKey, 'reporting'>;
  /** From useNavPreferences, so roles, hidden items and the saved order apply as on the rail. */
  resolved: ResolvedNavState;
  activeKey: string;
  onSelect: (key: string) => void;
  renderLabel: (item: NavItem) => string;
  badges: Record<string, number>;
}

/** What NavRail shows on phones. */
const RailBottomNav: React.FC<RailBottomNavProps> = ({
  surfaceKey,
  resolved,
  activeKey,
  onSelect,
  renderLabel,
  badges,
}) => {
  const { t } = useTranslation('mobile-nav');
  const config = MOBILE_NAV_CONFIG[surfaceKey];
  const navItems = useMemo(() => resolved.groups.flatMap(group => group.items), [resolved.groups]);

  const items = navItems.map((item): MobileNavItem => {
    const short = config.short?.[item.key];
    return {
      key: item.key,
      label: renderLabel(item),
      shortLabel: short && t(`short.${short}`, { defaultValue: renderLabel(item) }),
      icon: getNavItemIcon(surfaceKey, item),
      badge: badges[item.key],
      disabled: item.soon && !item.soonClickable,
      tag: item.soon ? t('soon', { defaultValue: 'Soon' }) : undefined,
    };
  });

  return (
    <MobileBottomNav items={items} rank={config.rank} activeKey={activeKey} onSelect={onSelect} />
  );
};

export default RailBottomNav;
