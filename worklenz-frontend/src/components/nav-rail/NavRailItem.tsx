import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { GripVertical, Pin } from 'lucide-react';
import { Tooltip } from '@/shared/antd-imports';
import { useTooltipTheme } from '@/hooks/useTooltipTheme';
import { useShowsCollapsed } from '@/components/sidebar/SidebarCollapsedContext';
import SidebarItem from '@/components/sidebar/SidebarItem';
import type { NavItem } from '@/features/navigation/nav-registry.types';

interface NavRailItemProps {
  item: NavItem;
  icon: React.ReactNode;
  label: string;
  active: boolean;
  isPinned: boolean;
  count?: number;
  onSelect: () => void;
  onTogglePin: () => void;
}

/** A sidebar item that can be dragged to another place and pinned as the section's first page. */
const NavRailItem: React.FC<NavRailItemProps> = ({
  item,
  icon,
  label,
  active,
  isPinned,
  count,
  onSelect,
  onTogglePin,
}) => {
  const { t } = useTranslation(['mobile-nav', 'home']);
  const { tooltipProps } = useTooltipTheme();
  const collapsed = useShowsCollapsed();
  const draggable = !item.lockedOrder;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.key, disabled: !draggable });

  const reorderLabel = t('customize.dragHandle', {
    ns: 'home',
    defaultValue: 'Reorder {{name}}. Press space to pick up, then use the arrow keys.',
    name: label,
  });
  const pinLabel = isPinned
    ? t('unpinDefault', { defaultValue: 'Stop opening this page first' })
    : t('pinDefault', { defaultValue: 'Open this page first' });

  return (
    <div
      ref={setNodeRef}
      className={`sidebar-row${isPinned && !collapsed ? ' is-pinned' : ''}${isDragging ? ' is-dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onPointerDown={draggable ? event => listeners?.onPointerDown?.(event) : undefined}
    >
      <SidebarItem
        icon={icon}
        label={label}
        active={active}
        count={count}
        tag={item.soon ? t('soon', { defaultValue: 'Soon' }) : undefined}
        disabled={item.soon && !item.soonClickable}
        onSelect={onSelect}
      />
      {draggable && (
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          aria-label={reorderLabel}
          className="sidebar-row__grip"
          onKeyDown={event => listeners?.onKeyDown?.(event)}
        >
          <GripVertical />
        </button>
      )}
      {!collapsed && (
        <Tooltip title={pinLabel} placement="right" {...tooltipProps}>
          <button
            type="button"
            className="sidebar-row__pin"
            aria-label={`${label}: ${pinLabel}`}
            aria-pressed={isPinned}
            onClick={onTogglePin}
            onPointerDown={event => event.stopPropagation()}
          >
            <Pin />
          </button>
        </Tooltip>
      )}
    </div>
  );
};

export default React.memo(NavRailItem);
