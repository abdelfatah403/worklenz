import type { MobileNavItem } from './mobile-nav.types';

const BAR_SLOTS = 5;

const isUsable = (item: MobileNavItem) => !item.disabled && !item.locked;

/**
 * Splits a section's pages between the bar and its More sheet. Everything stays on the bar when it
 * fits; otherwise the first four of `rank` the user can open do, in the order the section lists
 * them, and More takes the last slot.
 */
export const splitNavItems = (
  items: MobileNavItem[],
  rank: string[]
): { bar: MobileNavItem[]; more: MobileNavItem[] } => {
  if (items.length <= BAR_SLOTS && items.every(isUsable)) return { bar: items, more: [] };
  const main = new Set(
    rank
      .filter(key => items.some(item => item.key === key && isUsable(item)))
      .slice(0, BAR_SLOTS - 1)
  );
  return {
    bar: items.filter(item => main.has(item.key)),
    more: items.filter(item => !main.has(item.key)),
  };
};

/** A bar with a single page to open is no navigation at all. */
export const isWorthShowing = (items: MobileNavItem[]): boolean =>
  items.filter(isUsable).length > 1;
