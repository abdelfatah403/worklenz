import { ConfigProvider } from '@/shared/antd-imports';
import { useEffect } from 'react';
import { useAppSelector } from '../hooks/useAppSelector';
import { useAppDispatch } from '../hooks/useAppDispatch';
import ReportingSider from '../pages/reporting/sidebar/reporting-sider';
import { Outlet } from 'react-router-dom';
import { reportingApiService } from '@/api/reporting/reporting.api.service';
import { setCurrentOrganization } from '@/features/reporting/reporting.slice';
import { fetchOrganizationDetails } from '@/features/admin-center/admin-center.slice';
import GlobalUpgradeModal from '@/components/upgrade/GlobalUpgradeModal';
import {
  NAV_RAIL_BG_DARK,
  NAV_RAIL_BG_LIGHT,
  NAV_RAIL_DIVIDER_DARK,
  NAV_RAIL_DIVIDER_LIGHT,
} from '@/components/nav-rail/nav-rail-constants';
import '@/components/nav-rail/section-shell.css';
import logger from '@/utils/errorLogger';

/** Layout of the classic reports. */
const ReportingLayout = () => {
  const dispatch = useAppDispatch();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDark = themeMode === 'dark';
  const shellBg = isDark ? NAV_RAIL_BG_DARK : NAV_RAIL_BG_LIGHT;
  const borderColor = isDark ? NAV_RAIL_DIVIDER_DARK : NAV_RAIL_DIVIDER_LIGHT;
  const contentBg = isDark ? '#1f1f1f' : '#ffffff';

  const fetchCurrentOrganization = async () => {
    try {
      const response = await reportingApiService.getInfo();
      if (response.done) {
        dispatch(setCurrentOrganization(response.body?.organization_name));
      }
    } catch (error) {
      logger.error('Error fetching current organization', error);
    }
  };

  useEffect(() => {
    fetchCurrentOrganization();
    dispatch(fetchOrganizationDetails());
  }, [dispatch]);

  return (
    <ConfigProvider wave={{ disabled: true }}>
      <div
        className="section-shell"
        style={{ background: shellBg, '--shell-line': borderColor } as React.CSSProperties}
      >
        <ReportingSider />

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

export default ReportingLayout;
