import type { CSSProperties } from 'react';
import { theme } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { NAV_RAIL_BG_DARK, NAV_RAIL_BG_LIGHT } from '@/components/nav-rail/nav-rail-constants';

/** The current theme's colors for everything styled by mobile-nav.css and the header's styles. */
export const useMobileNavVars = (): CSSProperties => {
  const { token } = theme.useToken();
  const isDark = useAppSelector(state => state.themeReducer.mode) === 'dark';
  return {
    '--mobile-nav-bg': isDark ? NAV_RAIL_BG_DARK : NAV_RAIL_BG_LIGHT,
    '--mobile-nav-elevated': token.colorBgElevated,
    '--mobile-nav-field': token.colorFillTertiary,
    '--mobile-nav-line': token.colorBorderSecondary,
    '--mobile-nav-text': token.colorText,
    '--mobile-nav-muted': token.colorTextSecondary,
    '--mobile-nav-active': token.colorPrimary,
    '--mobile-nav-press': token.colorFillSecondary,
    '--mobile-nav-badge': token.colorError,
  } as CSSProperties;
};
