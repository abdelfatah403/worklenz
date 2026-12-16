import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { memo, useCallback, useMemo } from 'react';
import { theme } from '@/shared/antd-imports';

import NavRail from '@/components/nav-rail/NavRail';
import { useAppSelector } from '../hooks/useAppSelector';
import { useNavPreferences } from '@/features/navigation/useNavPreferences';
import {
  NAV_RAIL_BG_DARK,
  NAV_RAIL_BG_LIGHT,
  NAV_RAIL_DIVIDER_DARK,
  NAV_RAIL_DIVIDER_LIGHT,
} from '@/components/nav-rail/nav-rail-constants';
import type { SurfaceKey } from '@/features/navigation/nav-registry.types';
import { releaseDocsEditors } from '@/pages/projects/project-view-1/docs/docs-editor-release';
import '@/components/nav-rail/section-shell.css';

interface SimpleRailLayoutProps {
  surfaceKey: Exclude<SurfaceKey, 'reporting'>;
  // When provided, renders this instead of the routed <Outlet /> in the
  // content pane — used to show a gated/preview state (e.g. business-plan
  // upgrade preview) while keeping the rail navigation itself visible.
  contentOverride?: React.ReactNode;
}

// A thin left rail for pages whose sub-views are separate routes rather than
// local view-switching (Projects, Team Lead Reports) — some rail items are
// real, routed sub-pages (e.g. Projects > Time Entries), the rest are
// prototypes (`soon: true`). The panel itself uses the same chrome (width,
// background, collapse) as Home/Planner/Reporting/Client Portal so every
// page reads as one consistent shell.
const SimpleRailLayout: React.FC<SimpleRailLayoutProps> = memo(({ surfaceKey, contentOverride }) => {
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDark = themeMode === 'dark';
  const { token } = theme.useToken();
  const location = useLocation();
  const navigate = useNavigate();
  const { resolved } = useNavPreferences(surfaceKey);

  const railBg = isDark ? NAV_RAIL_BG_DARK : NAV_RAIL_BG_LIGHT;
  const railDividerColor = isDark ? NAV_RAIL_DIVIDER_DARK : NAV_RAIL_DIVIDER_LIGHT;

  const basePath = `/worklenz/${surfaceKey}`;

  const activeKey = useMemo(() => {
    const rest = location.pathname.startsWith(basePath)
      ? location.pathname.slice(basePath.length).replace(/^\//, '')
      : '';
    return rest || resolved.activeDefaultKey;
  }, [location.pathname, basePath, resolved.activeDefaultKey]);

  const handleSelect = useCallback(
    (itemKey: string) => {
      const nextPath = `${basePath}/${itemKey}`;
      if (location.pathname !== nextPath) releaseDocsEditors();
      navigate(nextPath);
    },
    [navigate, basePath, location.pathname]
  );

  return (
    <div
      className="section-shell"
      style={{ background: railBg, '--shell-line': railDividerColor } as React.CSSProperties}
    >
      <NavRail surfaceKey={surfaceKey} activeKey={activeKey} onSelect={handleSelect} />

      <div
        className="section-shell__content"
        style={{ padding: 'var(--shell-pad)', background: token.colorBgContainer }}
      >
        {contentOverride ?? <Outlet />}
      </div>
    </div>
  );
});

SimpleRailLayout.displayName = 'SimpleRailLayout';

export default SimpleRailLayout;
