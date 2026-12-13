import React from 'react';
import type { TFunction } from 'i18next';
import { Flex, Tooltip, theme } from '@/shared/antd-imports';
import { Avatar } from '@/components';
import { IProjectPhaseOwner } from '@/types/project/projectViewModel.types';

interface ProjectPhaseOwnersCellProps {
  owners?: IProjectPhaseOwner[] | null;
  t: TFunction;
  maxCount?: number;
  isDarkMode?: boolean;
}

/**
 * Projects list "Phase owners" cell: one avatar per person who owns phases of the project, with the
 * tooltip "<owner> — <phases>" (every phase they own). Extra owners collapse into "+N"; "—" when the
 * project has no phase owner.
 */
export const ProjectPhaseOwnersCell: React.FC<ProjectPhaseOwnersCellProps> = ({
  owners,
  t,
  maxCount = 3,
  isDarkMode = false,
}) => {
  const { token } = theme.useToken();
  const list = owners ?? [];

  if (list.length === 0) {
    return (
      <span aria-label={t('phaseOwnersNone', { defaultValue: 'No phase owners' })}>—</span>
    );
  }

  // "<owner> — <phase>, <phase>": names only, nothing to translate.
  const describe = (owner: IProjectPhaseOwner) =>
    `${owner.name} — ${(owner.phases ?? []).join(', ')}`;

  const visible = list.slice(0, maxCount);
  const hidden = list.slice(maxCount);

  return (
    <Flex align="center" data-testid="project-phase-owners">
      {visible.map((owner, index) => (
        <Tooltip key={owner.team_member_id} title={describe(owner)}>
          <span
            aria-label={describe(owner)}
            data-testid="project-phase-owner"
            style={{ display: 'inline-flex', marginInlineStart: index === 0 ? 0 : -6 }}
          >
            <Avatar
              src={owner.avatar_url || undefined}
              name={owner.name}
              size={26}
              isDarkMode={isDarkMode}
              className="border-0"
            />
          </span>
        </Tooltip>
      ))}
      {hidden.length > 0 && (
        <Tooltip
          title={
            <Flex vertical gap={2}>
              {hidden.map(owner => (
                <span key={owner.team_member_id}>{describe(owner)}</span>
              ))}
            </Flex>
          }
        >
          <span
            data-testid="project-phase-owners-more"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 26,
              height: 26,
              paddingInline: 4,
              marginInlineStart: -6,
              borderRadius: 13,
              fontSize: 11,
              fontWeight: 500,
              background: token.colorFillSecondary,
              color: token.colorText,
              border: `1px solid ${token.colorBgContainer}`,
            }}
          >
            {`+${hidden.length}`}
          </span>
        </Tooltip>
      )}
    </Flex>
  );
};

export default ProjectPhaseOwnersCell;
