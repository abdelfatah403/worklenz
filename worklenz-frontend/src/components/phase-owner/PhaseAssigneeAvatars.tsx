import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CrownFilled, theme } from '@/shared/antd-imports';
import { Avatar, Tooltip } from '@/components';

export interface IPhaseAvatarMember {
  id: string;
  name: string;
  avatar_url?: string;
  is_owner?: boolean;
}

interface PhaseAssigneeAvatarsProps {
  /** The phase's assignees. The owner (if any) is shown first, with a crown badge. */
  members: IPhaseAvatarMember[];
  maxCount?: number;
  size?: number;
  isDarkMode?: boolean;
  className?: string;
}

/**
 * Avatar stack of a phase's assignees. The phase owner comes first and carries a small crown badge;
 * their tooltip reads "<name> — Phase owner". Display only: clicks pass through to the parent.
 */
export const PhaseAssigneeAvatars: React.FC<PhaseAssigneeAvatarsProps> = ({
  members,
  maxCount = 3,
  size = 24,
  isDarkMode = false,
  className = '',
}) => {
  const { t } = useTranslation('phases-drawer');
  const { token } = theme.useToken();

  const ordered = useMemo(
    () => [...members.filter(member => member.is_owner), ...members.filter(member => !member.is_owner)],
    [members]
  );
  const visible = ordered.slice(0, maxCount);
  const hidden = ordered.slice(maxCount);
  const badgeSize = Math.max(12, Math.round(size * 0.55));

  return (
    <div className={`flex items-center -space-x-1 ${className}`} data-testid="phase-assignee-avatars">
      {visible.map(member => {
        const label = member.is_owner
          ? t('phaseOwnerTooltip', {
              defaultValue: '{{name}} — Phase owner',
              name: member.name,
            })
          : member.name;
        return (
          <Tooltip key={member.id} title={label} isDarkMode={isDarkMode}>
            <span
              className="relative inline-flex"
              aria-label={label}
              data-testid={member.is_owner ? 'phase-owner-avatar' : 'phase-assignee-avatar'}
            >
              {/* Avatar swallows clicks: let them reach the parent (e.g. the header's picker button). */}
              <span className="inline-flex" style={{ pointerEvents: 'none' }}>
                <Avatar
                  name={member.name}
                  src={member.avatar_url}
                  size={size}
                  isDarkMode={isDarkMode}
                  className="border-0"
                />
              </span>
              {member.is_owner && (
                <span
                  aria-hidden
                  data-testid="phase-owner-badge"
                  style={{
                    position: 'absolute',
                    top: -Math.round(badgeSize * 0.45),
                    right: -Math.round(badgeSize * 0.3),
                    width: badgeSize,
                    height: badgeSize,
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: token.colorBgElevated,
                    color: token.colorWarning,
                    boxShadow: token.boxShadowTertiary,
                    fontSize: Math.round(badgeSize * 0.7),
                    lineHeight: 1,
                    zIndex: 1,
                  }}
                >
                  <CrownFilled />
                </span>
              )}
            </span>
          </Tooltip>
        );
      })}
      {hidden.length > 0 && (
        <Tooltip title={hidden.map(member => member.name).join(', ')} isDarkMode={isDarkMode}>
          <span
            className="rounded-full flex items-center justify-center font-medium"
            style={{
              width: size,
              height: size,
              fontSize: Math.round(size * 0.4),
              background: token.colorFillSecondary,
              color: token.colorText,
              border: `1px solid ${token.colorBgContainer}`,
            }}
          >
            {`+${hidden.length}`}
          </span>
        </Tooltip>
      )}
    </div>
  );
};

export default PhaseAssigneeAvatars;
