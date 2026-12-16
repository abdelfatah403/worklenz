import { useMemo, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppSelector } from '../../../hooks/useAppSelector';
import { themeWiseColor } from '../../../utils/themeWiseColor';
import { useResponsive } from '../../../hooks/useResponsive';
import { useMixpanelTracking } from '../../../hooks/useMixpanelTracking';
import { MixpanelEvents, ClientPortalNavigationEventProps } from '../../../types/mixpanel-events.types';
import { colors } from '../../../styles/colors';
import NavRail from '@/components/nav-rail/NavRail';
import RailBottomNav from '@/components/mobile-nav/RailBottomNav';
import { useNavPreferences } from '@/features/navigation/useNavPreferences';
import type { NavItem } from '@/features/navigation/nav-registry.types';
import { useGetPortalCountsQuery } from '@/api/client-portal/portal-counts-api';

// Sidebar badges (Change Req., Discussions) refresh on this interval and on focus.
const PORTAL_COUNTS_POLL_MS = 60_000;

const ClientPortalSidebar = () => {
  // Keeps the cached counts query alive; the nav badges read it through their badgeSelector.
  useGetPortalCountsQuery(undefined, {
    pollingInterval: PORTAL_COUNTS_POLL_MS,
    refetchOnFocus: true,
  });

  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation('client-portal-common');
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDark = themeMode === 'dark';
  const { isMobile } = useResponsive();
  const { trackMixpanelEvent } = useMixpanelTracking();

  const { resolved, pin, unpin, isPinned, reorder, toggleCollapsed } = useNavPreferences('client-portal');

  const activeKey = useMemo(() => {
    const afterWorklenzString = location.pathname?.split('/worklenz/client-portal/')[1];
    return afterWorklenzString?.split('/')[0] || '';
  }, [location.pathname]);

  const renderLabel = useCallback(
    (item: NavItem) => {
      if (typeof item.label === 'string') return item.label;
      return t(item.label.i18nKey, { defaultValue: item.label.defaultValue });
    },
    [t]
  );

  const handleSelect = useCallback(
    (itemKey: string) => {
      const navigationProps: ClientPortalNavigationEventProps = {
        from_page: activeKey,
        to_page: itemKey,
        navigation_method: 'sidebar',
        page: 'client_portal',
        source: 'sidebar',
      };
      trackMixpanelEvent(MixpanelEvents.CLIENT_PORTAL_NAVIGATION, navigationProps);
      navigate(`/worklenz/client-portal/${itemKey}`);
    },
    [activeKey, trackMixpanelEvent, navigate]
  );

  if (isMobile) {
    return (
      <RailBottomNav
        surfaceKey="client-portal"
        resolved={resolved}
        activeKey={activeKey}
        onSelect={handleSelect}
        renderLabel={renderLabel}
      />
    );
  }

  return (
    <div
      style={{
        background: themeWiseColor('#fff', colors.darkGray, themeMode),
        height: '100%',
      }}
    >
      <NavRail
        resolved={resolved}
        activeKey={activeKey}
        isDark={isDark}
        onSelect={handleSelect}
        isPinned={isPinned}
        onPin={pin}
        onUnpin={unpin}
        onReorder={reorder}
        onToggleCollapse={toggleCollapsed}
        renderLabel={renderLabel}
      />
    </div>
  );
};

export default ClientPortalSidebar;
