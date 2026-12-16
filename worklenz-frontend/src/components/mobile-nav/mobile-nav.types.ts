import type { ReactNode } from 'react';

export interface MobileNavItem {
  key: string;
  label: string;
  /** Shorter wording for the bar, where a long label would be cut off. */
  shortLabel?: string;
  icon: ReactNode;
  badge?: number;
  /** Heading of the block it sits under in the More sheet. */
  group?: string;
  /** Coming soon: listed, but can't be opened. */
  disabled?: boolean;
  /** Not in the current plan: listed with a crown, and opens the upgrade prompt. */
  locked?: boolean;
  /** Small note beside the label in the More sheet, such as "Soon". */
  tag?: string;
}
