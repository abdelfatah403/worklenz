import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Sidebar from '@/components/sidebar/Sidebar';
import SidebarGroup from '@/components/sidebar/SidebarGroup';
import SidebarItem from '@/components/sidebar/SidebarItem';
import { reportingsItems, type ReportingMenuItems } from '@/lib/reporting/reporting-constants';
import { ReportingModePaddle } from '@/components/reporting/ReportingModePaddle';
import MobileBottomNav from '@/components/mobile-nav/MobileBottomNav';
import type { MobileNavItem } from '@/components/mobile-nav/mobile-nav.types';
import {
  CLASSIC_REPORTS_ICONS,
  CLASSIC_REPORTS_RANK,
} from '@/components/mobile-nav/mobile-nav-config';
import { useResponsive } from '@/hooks/useResponsive';

const CLASSIC_BASE_PATH = '/worklenz/reporting';

/** The classic reports' sidebar, or the bottom bar on phones. */
const ReportingSider = () => {
  const { t } = useTranslation('reporting-sidebar');
  const location = useLocation();
  const navigate = useNavigate();
  const { isMobile } = useResponsive();
  const { topItems, groups } = useMemo(() => {
    const top: ReportingMenuItems[] = [];
    const grouped: Array<{
      key: string;
      labelKey: string;
      defaultLabel: string;
      items: ReportingMenuItems[];
    }> = [];

    for (const item of reportingsItems) {
      if (item.children?.length) {
        grouped.push({
          key: item.key,
          labelKey: item.name,
          defaultLabel: item.defaultValue,
          items: item.children,
        });
      } else {
        top.push(item);
      }
    }

    return { topItems: top, groups: grouped };
  }, []);

  const activeKey = useMemo(() => {
    const after = location.pathname.split(`${CLASSIC_BASE_PATH}/`)[1] ?? '';
    return after.split('/')[0];
  }, [location.pathname]);

  if (isMobile) {
    // Every item's endpoint is its key.
    const toMobileItem = (item: ReportingMenuItems, group?: string): MobileNavItem => {
      const Icon = CLASSIC_REPORTS_ICONS[item.key];
      return {
        key: item.endpoint,
        label: t(item.name, { defaultValue: item.defaultValue }),
        icon: Icon ? <Icon /> : item.icon,
        group,
      };
    };
    return (
      <MobileBottomNav
        items={[
          ...topItems.map(item => toMobileItem(item)),
          ...groups.flatMap(group => {
            const groupLabel = t(group.labelKey, { defaultValue: group.defaultLabel });
            return group.items.map(item => toMobileItem(item, groupLabel));
          }),
        ]}
        rank={CLASSIC_REPORTS_RANK}
        activeKey={activeKey}
        onSelect={endpoint => navigate(`${CLASSIC_BASE_PATH}/${endpoint}`)}
        sheetExtra={<ReportingModePaddle mode="classic" className="mobile-nav-sheet__extra" />}
      />
    );
  }

  const renderItem = (item: ReportingMenuItems) => {
    const Icon = CLASSIC_REPORTS_ICONS[item.key];
    return (
      <SidebarItem
        key={item.key}
        icon={Icon ? <Icon /> : item.icon}
        label={t(item.name, { defaultValue: item.defaultValue })}
        active={activeKey === item.endpoint || activeKey === item.key}
        to={`${CLASSIC_BASE_PATH}/${item.endpoint}`}
      />
    );
  };

  return (
    <Sidebar
      title={t('reportsTitle', { defaultValue: 'Reports' })}
      top={collapsed => (
        <ReportingModePaddle
          mode="classic"
          density={collapsed ? 'wide' : 'narrow'}
          collapsed={collapsed}
          className="sidebar__top"
        />
      )}
    >
      {topItems.map(renderItem)}
      {groups.map(group => (
        <SidebarGroup
          key={group.key}
          label={t(group.labelKey, { defaultValue: group.defaultLabel })}
        >
          {group.items.map(renderItem)}
        </SidebarGroup>
      ))}
    </Sidebar>
  );
};

export default ReportingSider;
