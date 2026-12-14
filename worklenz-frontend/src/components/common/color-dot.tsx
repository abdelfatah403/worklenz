import React from 'react';
import { theme } from '@/shared/antd-imports';

const DOT_SIZE = 10;

interface ColorDotProps {
  /** Dot color; a neutral token color when missing. */
  color?: string | null;
  testId?: string;
}

/** Round color marker shown next to a name (decorative: the name carries the meaning). */
export const ColorDot: React.FC<ColorDotProps> = ({ color, testId = 'color-dot' }) => {
  const { token } = theme.useToken();
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      style={{
        display: 'inline-block',
        flex: 'none',
        width: DOT_SIZE,
        height: DOT_SIZE,
        borderRadius: '50%',
        background: color || token.colorTextQuaternary,
        // Keeps dark colors visible on the dark theme.
        boxShadow: `0 0 0 1px ${token.colorBorderSecondary}`,
      }}
    />
  );
};
