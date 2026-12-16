import { ConfigProvider } from '@/shared/antd-imports';
import { Outlet, useLocation } from 'react-router-dom';
import { useAppSelector } from '@/hooks/useAppSelector';
import { AnalyticsSidebar } from '@/components/reporting/analytics/AnalyticsSidebar';
import GlobalUpgradeModal from '@/components/upgrade/GlobalUpgradeModal';
import {
  NAV_RAIL_BG_DARK,
  NAV_RAIL_BG_LIGHT,
  NAV_RAIL_DIVIDER_DARK,
  NAV_RAIL_DIVIDER_LIGHT,
} from '@/components/nav-rail/nav-rail-constants';
import '@/components/nav-rail/section-shell.css';
import { ANALYTICS_BASE_PATH } from '@/lib/reporting/analytics-nav';

/** Layout of Reporting & Analytics. */
const AnalyticsReportingLayout = () => {
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDark = themeMode === 'dark';
  const location = useLocation();
  const shellBg = isDark ? NAV_RAIL_BG_DARK : NAV_RAIL_BG_LIGHT;
  const borderColor = isDark ? NAV_RAIL_DIVIDER_DARK : NAV_RAIL_DIVIDER_LIGHT;
  const isHubIndex =
    location.pathname === ANALYTICS_BASE_PATH ||
    location.pathname === `${ANALYTICS_BASE_PATH}/`;
  // The report gallery's cards need a ground to stand on.
  const hubBg = isDark ? '#141414' : '#f5f5f5';
  const contentBg = isHubIndex ? hubBg : isDark ? '#1f1f1f' : '#ffffff';

  return (
    <ConfigProvider wave={{ disabled: true }}>
      <div
        className="section-shell"
        style={{ background: shellBg, '--shell-line': borderColor } as React.CSSProperties}
      >
        <AnalyticsSidebar />

        <div
          className="section-shell__content"
          style={{ padding: 'var(--shell-pad)', background: contentBg }}
        >
          <Outlet />
        </div>
      </div>

      <GlobalUpgradeModal />
    </ConfigProvider>
  );
};

export default AnalyticsReportingLayout;
