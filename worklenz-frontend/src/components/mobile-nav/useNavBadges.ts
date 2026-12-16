import { shallowEqual } from 'react-redux';
import { useAppSelector } from '@/hooks/useAppSelector';
import type { NavGroup } from '@/features/navigation/nav-registry.types';

/** The count on each item, by key: from its own selector, or from the page that shows the nav. */
export const useNavBadges = (
  groups: NavGroup[],
  extra?: Record<string, number>
): Record<string, number> => {
  const counts = useAppSelector(state => {
    const values: Record<string, number> = {};
    for (const item of groups.flatMap(group => group.items)) {
      if (item.badgeSelector) values[item.key] = item.badgeSelector(state);
    }
    return values;
  }, shallowEqual);
  return { ...counts, ...extra };
};
