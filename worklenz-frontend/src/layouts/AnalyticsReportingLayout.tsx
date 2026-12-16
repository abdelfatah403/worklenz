import { ConfigProvider } from '@/shared/antd-imports';
import { Outlet, useLocation } from 'react-router-dom';
import { useAppSelector } from '@/hooks/useAppSelector';
import { AnalyticsSidebar } from '@/components/reporting/analytics/AnalyticsSidebar';
import GlobalUpgradeModal from '@/components/upgrade/GlobalUpgradeModal';
import '@/components/nav-rail/section-shell.css';
import { ANALYTICS_BASE_PATH } from '@/lib/reporting/analytics-nav';

/**
 * Dedicated layout for Reporting & Analytics — uses the prototype list sidebar,
 * not the shared NavRail used by classic reporting.
 */
const AnalyticsReportingLayout = () => {
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDark = themeMode === 'dark';
  const location = useLocation();
  const shellBg = isDark ? '#141414' : '#f5f5f5';
  const borderColor = isDark ? '#303030' : '#f0f0f0';
  const isHubIndex =
    location.pathname === ANALYTICS_BASE_PATH ||
    location.pathname === `${ANALYTICS_BASE_PATH}/`;
  const contentBg = isHubIndex ? shellBg : isDark ? '#1f1f1f' : '#ffffff';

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
