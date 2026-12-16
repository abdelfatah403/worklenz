import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown } from 'lucide-react';
import { Tooltip } from '@/shared/antd-imports';
import { useTooltipTheme } from '@/hooks/useTooltipTheme';
import { useShowsCollapsed } from './SidebarCollapsedContext';

interface SidebarItemProps {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  /** Things waiting there, shown on the icon. */
  count?: number;
  /** Small note under the label, such as "Soon". */
  tag?: string;
  /** Listed, but can't be opened. */
  disabled?: boolean;
  /** Why a crown shows: the plan this needs. */
  lockedLabel?: string;
  /** Makes it a link, so it can be opened in a new tab. Otherwise give `onSelect`. */
  to?: string;
  onSelect?: () => void;
}

/** One page in the sidebar: its icon, with the name under it unless collapsed. */
const SidebarItem: React.FC<SidebarItemProps> = ({
  icon,
  label,
  active = false,
  count = 0,
  tag,
  disabled = false,
  lockedLabel,
  to,
  onSelect,
}) => {
  const { tooltipProps } = useTooltipTheme();
  const collapsed = useShowsCollapsed();
  const labelRef = useRef<HTMLSpanElement>(null);
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);

  const note = lockedLabel || tag;
  const fullLabel = note ? `${label} (${note})` : label;

  // Only says what can't be read already: every name when collapsed, or one that is cut off.
  const handleTooltipChange = (isOpen: boolean) => {
    const name = labelRef.current;
    const isCut = !!name && name.scrollHeight > name.clientHeight;
    setIsTooltipOpen(isOpen && (collapsed || !!lockedLabel || isCut));
  };

  const props = {
    className: `sidebar-item${active ? ' is-active' : ''}${disabled ? ' is-disabled' : ''}`,
    'aria-label': count > 0 ? `${fullLabel} (${count})` : fullLabel,
    'aria-current': active ? ('page' as const) : undefined,
  };
  const content = (
    <>
      <span className="sidebar-item__icon" aria-hidden>
        {icon}
        {count > 0 && <span className="sidebar-item__count">{count > 99 ? '99+' : count}</span>}
        {lockedLabel && <Crown className="sidebar-item__crown" />}
      </span>
      {!collapsed && (
        <span ref={labelRef} className="sidebar-item__label">
          {label}
        </span>
      )}
      {!collapsed && tag && <span className="sidebar-item__tag">{tag}</span>}
    </>
  );

  const item =
    to && !disabled ? (
      <Link to={to} draggable={false} {...props}>
        {content}
      </Link>
    ) : (
      <button
        type="button"
        aria-disabled={disabled || undefined}
        onClick={disabled ? undefined : onSelect}
        {...props}
      >
        {content}
      </button>
    );

  return (
    <Tooltip
      title={fullLabel}
      placement="right"
      open={isTooltipOpen}
      onOpenChange={handleTooltipChange}
      {...tooltipProps}
    >
      {item}
    </Tooltip>
  );
};

export default SidebarItem;
