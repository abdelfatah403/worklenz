import React, { useMemo } from 'react';
import { shallowEqual } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { useAppSelector } from '@/hooks/useAppSelector';
import type {
  NavItem,
  ResolvedNavState,
  SurfaceKey,
} from '@/features/navigation/nav-registry.types';
import type { MobileNavItem } from './mobile-nav.types';
import { MOBILE_NAV_CONFIG } from './mobile-nav-config';
import MobileBottomNav from './MobileBottomNav';

interface RailBottomNavProps {
  surfaceKey: Exclude<SurfaceKey, 'reporting'>;
  /** From useNavPreferences, so roles, hidden items and the saved order apply as on the rail. */
  resolved: ResolvedNavState;
  activeKey: string;
  onSelect: (key: string) => void;
  renderLabel: (item: NavItem) => string;
}

/** What a page that mounts a NavRail shows on phones instead. */
const RailBottomNav: React.FC<RailBottomNavProps> = ({
  surfaceKey,
  resolved,
  activeKey,
  onSelect,
  renderLabel,
}) => {
  const { t } = useTranslation('mobile-nav');
  const config = MOBILE_NAV_CONFIG[surfaceKey];
  const navItems = useMemo(() => resolved.groups.flatMap(group => group.items), [resolved.groups]);

  const badges = useAppSelector(
    state => navItems.map(item => item.badgeSelector?.(state) ?? 0),
    shallowEqual
  );

  const items = navItems.map((item, index): MobileNavItem => {
    const Icon = config.icons[item.key];
    const short = config.short?.[item.key];
    return {
      key: item.key,
      label: renderLabel(item),
      shortLabel: short && t(`short.${short}`, { defaultValue: renderLabel(item) }),
      icon: Icon ? <Icon /> : item.icon,
      badge: badges[index],
      disabled: item.soon && !item.soonClickable,
      tag: item.soon ? t('soon', { defaultValue: 'Soon' }) : undefined,
    };
  });

  return (
    <MobileBottomNav items={items} rank={config.rank} activeKey={activeKey} onSelect={onSelect} />
  );
};

export default RailBottomNav;
