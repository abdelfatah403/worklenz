import React from 'react';
import i18next from 'i18next';
import { useTranslation } from 'react-i18next';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Tooltip } from '@/shared/antd-imports';
import { useTooltipTheme } from '@/hooks/useTooltipTheme';
import { useMobileNavVars } from '@/components/mobile-nav/useMobileNavVars';
import { SidebarCollapsedProvider } from './SidebarCollapsedContext';
import { useSidebarCollapsed } from './useSidebarCollapsed';
import { useSidebarSlide } from './useSidebarSlide';
import './sidebar.css';

interface SidebarProps {
  /** The section's name, for screen readers. */
  title: string;
  /** Shown above the list. */
  top?: (collapsed: boolean) => React.ReactNode;
  children: React.ReactNode;
}

/**
 * The left sidebar of every section on tablets and desktop: a slim bar of icons with their names
 * under them, or the icons alone when collapsed. Phones have MobileBottomNav.
 */
const Sidebar: React.FC<SidebarProps> = ({ title, top, children }) => {
  const { t } = useTranslation('mobile-nav');
  const { tooltipProps } = useTooltipTheme();
  const vars = useMobileNavVars();
  const { collapsed, toggleCollapsed } = useSidebarCollapsed();
  const { ref, rememberPlaces } = useSidebarSlide(collapsed);
  const toggleLabel = collapsed
    ? t('expandSidebar', { defaultValue: 'Expand sidebar' })
    : t('collapseSidebar', { defaultValue: 'Collapse sidebar' });

  const handleToggle = () => {
    rememberPlaces();
    toggleCollapsed();
  };

  return (
    <nav
      ref={ref}
      className={`sidebar${collapsed ? ' is-collapsed' : ''}`}
      style={vars}
      aria-label={title}
      // Where long names may be split
      lang={i18next.language === 'alb' ? 'sq' : i18next.language}
    >
      <SidebarCollapsedProvider value={collapsed}>
        {top?.(collapsed)}
        <div className="sidebar__list">{children}</div>
      </SidebarCollapsedProvider>
      <div className="sidebar__foot">
        <Tooltip title={toggleLabel} placement="right" {...tooltipProps}>
          <button
            type="button"
            className="sidebar__toggle"
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            onClick={handleToggle}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </Tooltip>
      </div>
    </nav>
  );
};

export default Sidebar;
