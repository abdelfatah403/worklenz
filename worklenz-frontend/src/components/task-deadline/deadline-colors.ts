import { theme } from 'antd';
import type { GlobalToken } from 'antd';
import { useMemo } from 'react';

import { DeadlineState } from '@/utils/task-date-rules';

/**
 * Colours of the task Deadline, so it stands out from the start date everywhere it is shown
 * (list column, task drawer, board cards).
 *
 * Every value is an Ant Design palette token, picked per theme so text keeps a contrast of at least
 * 4.5:1 on the container background and on its own tint:
 *   normal   volcano (the Deadline accent, also used for the column header)
 *   today    orange on the warning tint, with a clock icon
 *   overdue  strong red on the error tint, with an alert icon, semibold
 *   done     the secondary text colour (muted)
 */

export interface DeadlineTone {
  color: string;
  background: string;
  fontWeight: number;
}

export interface DeadlineColors {
  /** Accent of the Deadline label / column header. */
  accent: string;
  tones: Record<DeadlineState, DeadlineTone>;
}

export const getDeadlineColors = (token: GlobalToken, isDarkMode: boolean): DeadlineColors => {
  const accent = token.volcano7;
  return {
    accent,
    tones: {
      none: { color: accent, background: 'transparent', fontWeight: 400 },
      normal: { color: accent, background: 'transparent', fontWeight: 500 },
      today: {
        color: isDarkMode ? token.orange7 : token.orange8,
        background: token.colorWarningBg,
        fontWeight: 500,
      },
      overdue: {
        color: isDarkMode ? token.red8 : token.red7,
        background: token.colorErrorBg,
        fontWeight: 600,
      },
      done: { color: token.colorTextSecondary, background: 'transparent', fontWeight: 400 },
    },
  };
};

/**
 * TRUE when the token set comes from the dark algorithm. Read from the tokens themselves (the container
 * background is dark), so the colours follow whatever ConfigProvider the component is rendered in.
 */
export const isDarkToken = (token: GlobalToken): boolean => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(token.colorBgContainer);
  if (!match) return false;
  const [red, green, blue] = match.slice(1).map(channel => parseInt(channel, 16));
  return (red * 299 + green * 587 + blue * 114) / 1000 < 128;
};

export const useDeadlineColors = (): DeadlineColors => {
  const { token } = theme.useToken();
  return useMemo(() => getDeadlineColors(token, isDarkToken(token)), [token]);
};
