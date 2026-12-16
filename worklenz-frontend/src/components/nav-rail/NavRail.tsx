import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import Sidebar from '@/components/sidebar/Sidebar';
import { getNavItemIcon } from '@/components/mobile-nav/mobile-nav-config';
import RailBottomNav from '@/components/mobile-nav/RailBottomNav';
import { useNavBadges } from '@/components/mobile-nav/useNavBadges';
import { useNavPreferences } from '@/features/navigation/useNavPreferences';
import type { NavItem, SurfaceKey } from '@/features/navigation/nav-registry.types';
import { useResponsive } from '@/hooks/useResponsive';
import NavRailItem from './NavRailItem';

/** Each section's name in the header, so the two always match. */
const TITLE_KEYS: Record<Exclude<SurfaceKey, 'reporting'>, string> = {
  home: 'home',
  projects: 'projects',
  planner: 'planner',
  'client-portal': 'client-portal',
  finance: 'finance',
  'team-lead-reports': 'my-team-reports',
};

interface NavRailProps {
  surfaceKey: Exclude<SurfaceKey, 'reporting'>;
  activeKey: string;
  onSelect: (key: string) => void;
  /** Counts the page works out itself, by item key. */
  badges?: Record<string, number>;
}

/**
 * A section's pages: the left sidebar, or the bottom bar on phones. Roles, hidden items, the
 * pinned page and the order people drag the items into all come from useNavPreferences.
 */
const NavRail: React.FC<NavRailProps> = ({ surfaceKey, activeKey, onSelect, badges }) => {
  const { surface, resolved, pin, unpin, isPinned, reorder } = useNavPreferences(surfaceKey);
  const { groups } = resolved;
  const { isMobile } = useResponsive();
  const counts = useNavBadges(groups, badges);

  const namespaces = surface.groups.flatMap(group =>
    group.items.flatMap(item => (typeof item.label === 'string' ? [] : item.label.i18nNs))
  );
  const { t } = useTranslation(['navbar', ...new Set(namespaces)]);
  const renderLabel = ({ label }: NavItem) =>
    typeof label === 'string'
      ? label
      : t(label.i18nKey, { ns: label.i18nNs, defaultValue: label.defaultValue });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    // An item dropped in another group goes back to where it was.
    const group = groups.find(({ items }) => items.some(item => item.key === active.id));
    if (!group) return;
    const order = group.items.filter(item => !item.lockedOrder).map(item => item.key);
    const from = order.indexOf(String(active.id));
    const to = order.indexOf(String(over.id));
    if (from !== -1 && to !== -1) reorder(group.key, arrayMove(order, from, to));
  };

  if (isMobile) {
    return (
      <RailBottomNav
        surfaceKey={surfaceKey}
        resolved={resolved}
        activeKey={activeKey}
        onSelect={onSelect}
        renderLabel={renderLabel}
        badges={counts}
      />
    );
  }

  return (
    <Sidebar title={t(TITLE_KEYS[surfaceKey], { ns: 'navbar' })}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        {groups.map(group => (
          <SortableContext
            key={group.key}
            items={group.items.filter(item => !item.lockedOrder).map(item => item.key)}
            strategy={verticalListSortingStrategy}
          >
            {group.items.map(item => (
              <NavRailItem
                key={item.key}
                item={item}
                icon={getNavItemIcon(surfaceKey, item)}
                label={renderLabel(item)}
                active={activeKey === item.key}
                isPinned={isPinned(item.key)}
                count={counts[item.key]}
                onSelect={() => onSelect(item.key)}
                onTogglePin={() => (isPinned(item.key) ? unpin() : pin(item.key))}
              />
            ))}
          </SortableContext>
        ))}
      </DndContext>
    </Sidebar>
  );
};

export default NavRail;
