import React from 'react';
import { theme } from '@/shared/antd-imports';

/** Theme colours for inbox.css. Anything rendered outside .wl-inbox (dialogs) needs them too. */
export const useInboxVars = (): React.CSSProperties => {
  const { token } = theme.useToken();
  return {
    '--inbox-bg': token.colorBgLayout,
    '--inbox-panel': token.colorBgContainer,
    '--inbox-header': token.colorFillQuaternary,
    '--inbox-border': token.colorBorderSecondary,
    '--inbox-hover': token.colorFillTertiary,
    '--inbox-active': token.colorFillSecondary,
    '--inbox-text': token.colorText,
    '--inbox-text-secondary': token.colorTextSecondary,
    '--inbox-accent': token.colorPrimary,
    '--inbox-accent-bg': token.colorPrimaryBg,
    '--inbox-danger': token.colorError,
    '--inbox-danger-bg': token.colorErrorBg,
  } as React.CSSProperties;
};
