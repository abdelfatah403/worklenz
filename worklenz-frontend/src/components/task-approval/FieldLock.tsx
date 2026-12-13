import React from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@/shared/antd-imports';

interface FieldLockProps {
  /** The field is read-only for this user. */
  isLocked: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Makes a task field read-only for a Member (dates, assignees, labels, phase, priority): the control
 * inside cannot be reached by mouse or keyboard, shows no hover affordance, and a tooltip says why.
 * The server refuses the change in any case; this is only what the user sees.
 */
export const FieldLock: React.FC<FieldLockProps> = ({ isLocked, children, className }) => {
  const { t } = useTranslation('task-permissions');
  if (!isLocked) return <>{children}</>;
  return (
    <Tooltip
      title={t('fieldLockedTooltip', { defaultValue: 'Only team leads and managers can change this' })}
    >
      <div
        className={`cursor-not-allowed ${className || ''}`}
        data-field-locked="true"
        aria-disabled="true"
      >
        <div style={LOCKED_CONTENT_STYLE} inert>
          {children}
        </div>
      </div>
    </Tooltip>
  );
};

// Static content
const LOCKED_CONTENT_STYLE: React.CSSProperties = { pointerEvents: 'none' };

export default FieldLock;
