import React, { useCallback, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Sidebar from '@/components/sidebar/Sidebar';
import SidebarGroup from '@/components/sidebar/SidebarGroup';
import SidebarItem from '@/components/sidebar/SidebarItem';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAuthService } from '@/hooks/useAuth';
import { openUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { canUseFeature } from '@/utils/subscription-utils';
import {
  ANALYTICS_NAV,
  analyticsPath,
  buildAnalyticsNavGroups,
  type AnalyticsNavItem,
} from '@/lib/reporting/analytics-nav';
import {
  syncTemplatesToCustomReports,
  useAnalyticsCustomReports,
} from '@/features/reporting/analytics-custom-reports';
import { analyticsTemplatesApiService } from '@/api/reporting/analytics-templates.api.service';
import { ReportingModePaddle } from '@/components/reporting/ReportingModePaddle';
import MobileBottomNav from '@/components/mobile-nav/MobileBottomNav';
import type { MobileNavItem } from '@/components/mobile-nav/mobile-nav.types';
import {
  ANALYTICS_REPORTS_ICONS,
  ANALYTICS_REPORTS_RANK,
  CustomReportIcon,
} from '@/components/mobile-nav/mobile-nav-config';
import { useResponsive } from '@/hooks/useResponsive';

/**
 * The sidebar of Reporting & Analytics, or the bottom bar on phones. The Custom reports group shows
 * once the user has saved one.
 */
export const AnalyticsSidebar: React.FC = () => {
  const { t } = useTranslation('reporting-analytics');
  const dispatch = useAppDispatch();
  const authService = useAuthService();
  const session = authService.getCurrentSession();
  const location = useLocation();
  const navigate = useNavigate();
  const { isMobile } = useResponsive();
  const { customReports, refreshCustomReports, storageKey } = useAnalyticsCustomReports();
  // Sync API-saved templates (all report kinds) into the Custom reports sidebar group.
  useEffect(() => {
    let cancelled = false;
    // Capture before await so a workspace switch mid-flight cannot leak templates.
    const storageKeyAtFetch = storageKey;
    void (async () => {
      try {
        const res = await analyticsTemplatesApiService.listTemplates('all');
        if (!cancelled && res.done && Array.isArray(res.body)) {
          syncTemplatesToCustomReports(res.body, storageKeyAtFetch);
          refreshCustomReports();
        }
      } catch {
        // Keep existing local custom templates if sync fails.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshCustomReports, storageKey]);

  const openUpgrade = useCallback(() => {
    dispatch(openUpgradeModal('default'));
  }, [dispatch]);

  const groups = useMemo(
    () => buildAnalyticsNavGroups(customReports),
    [customReports]
  );

  const activeKey = useMemo(() => {
    const rest = location.pathname.replace(/^\/worklenz\/reporting\/analytics\/?/, '');
    if (!rest) return 'all-reports';
    if (rest.startsWith('custom/')) return `custom-${rest.slice('custom/'.length).split('/')[0]}`;
    return rest.split('/')[0];
  }, [location.pathname]);

  const isLocked = (item: AnalyticsNavItem) =>
    Boolean(item.requiredFeature && !canUseFeature(session, item.requiredFeature));
  const isComingSoon = (item: AnalyticsNavItem) => item.enabled === false && !isLocked(item);
  /** Custom reports have the name the user gave them. */
  const labelOf = (item: AnalyticsNavItem) =>
    item.key.startsWith('custom-')
      ? item.defaultLabel
      : t(item.labelKey, { defaultValue: item.defaultLabel });
  const tagOf = (item: AnalyticsNavItem) =>
    isComingSoon(item) ? t('comingSoonBadge', { defaultValue: 'Coming soon' }) : undefined;

  if (isMobile) {
    const toMobileItem = (item: AnalyticsNavItem, group?: string): MobileNavItem => {
      const Icon = ANALYTICS_REPORTS_ICONS[item.key] ?? CustomReportIcon;
      return {
        key: item.key,
        label: labelOf(item),
        icon: <Icon />,
        group,
        locked: isLocked(item),
        disabled: isComingSoon(item),
        tag: tagOf(item),
      };
    };
    const reports = [ANALYTICS_NAV.allReports, ...groups.flatMap(group => group.items)];
    return (
      <MobileBottomNav
        items={[
          toMobileItem(ANALYTICS_NAV.allReports),
          ...groups.flatMap(group => {
            const groupLabel = t(group.labelKey, { defaultValue: group.defaultLabel });
            return group.items.map(item => toMobileItem(item, groupLabel));
          }),
        ]}
        rank={ANALYTICS_REPORTS_RANK}
        activeKey={activeKey}
        onSelect={key => {
          const report = reports.find(item => item.key === key);
          if (!report) return;
          if (isLocked(report)) openUpgrade();
          else navigate(analyticsPath(report.path));
        }}
        sheetExtra={<ReportingModePaddle mode="custom" className="mobile-nav-sheet__extra" />}
      />
    );
  }

  const renderItem = (item: AnalyticsNavItem) => {
    const Icon = ANALYTICS_REPORTS_ICONS[item.key] ?? CustomReportIcon;
    const locked = isLocked(item);
    return (
      <SidebarItem
        key={item.key}
        icon={<Icon />}
        label={labelOf(item)}
        active={activeKey === item.key}
        tag={tagOf(item)}
        disabled={isComingSoon(item)}
        lockedLabel={locked ? t('businessPlanBadge', { defaultValue: 'Business' }) : undefined}
        to={locked ? undefined : analyticsPath(item.path)}
        onSelect={locked ? openUpgrade : undefined}
      />
    );
  };

  return (
    <Sidebar
      title={t('reportsTitle', { defaultValue: 'Reports' })}
      top={collapsed => (
        <ReportingModePaddle
          mode="custom"
          density={collapsed ? 'wide' : 'narrow'}
          collapsed={collapsed}
          className="sidebar__top"
        />
      )}
    >
      {renderItem(ANALYTICS_NAV.allReports)}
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

export default AnalyticsSidebar;
