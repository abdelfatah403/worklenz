import { useMemo, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMixpanelTracking } from '../../../hooks/useMixpanelTracking';
import { MixpanelEvents, ClientPortalNavigationEventProps } from '../../../types/mixpanel-events.types';
import NavRail from '@/components/nav-rail/NavRail';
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
  const { trackMixpanelEvent } = useMixpanelTracking();

  const activeKey = useMemo(() => {
    const afterWorklenzString = location.pathname?.split('/worklenz/client-portal/')[1];
    return afterWorklenzString?.split('/')[0] || '';
  }, [location.pathname]);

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

  return <NavRail surfaceKey="client-portal" activeKey={activeKey} onSelect={handleSelect} />;
};

export default ClientPortalSidebar;
