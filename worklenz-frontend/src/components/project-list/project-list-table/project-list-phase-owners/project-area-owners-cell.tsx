import React, { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { Flex, Tooltip, Typography } from '@/shared/antd-imports';
import { Avatar } from '@/components';
import { IProjectPhaseOwner } from '@/types/project/projectViewModel.types';
import { getPhaseAreaOwners, PhaseArea } from './phase-area-owners';
import { ProjectPhaseOwnersCell } from './project-phase-owners-cell';

interface ProjectAreaOwnersCellProps {
  owners?: IProjectPhaseOwner[] | null;
  area: PhaseArea;
  t: TFunction;
  isDarkMode?: boolean;
}

/**
 * Projects list "Exterior owner" / "Interior owner" cell: the owner(s) of the project's phases
 * whose name contains "Exterior" / "Interior". One owner shows avatar + name; several show the
 * phase-owner avatar group (tooltip "<owner> — <phase>"); "—" when there is none.
 */
export const ProjectAreaOwnersCell: React.FC<ProjectAreaOwnersCellProps> = ({
  owners,
  area,
  t,
  isDarkMode = false,
}) => {
  const areaOwners = useMemo(() => getPhaseAreaOwners(owners, area), [owners, area]);

  if (areaOwners.length === 0) {
    const label =
      area === 'exterior'
        ? t('exteriorOwnerNone', { defaultValue: 'No exterior owner' })
        : t('interiorOwnerNone', { defaultValue: 'No interior owner' });
    return (
      <span aria-label={label} data-testid={`project-${area}-owner-none`}>
        —
      </span>
    );
  }

  if (areaOwners.length > 1) {
    return <ProjectPhaseOwnersCell owners={areaOwners} t={t} isDarkMode={isDarkMode} />;
  }

  const [owner] = areaOwners;
  // "<owner> — <phase>": names only, nothing to translate.
  const description = `${owner.name} — ${owner.phases.join(', ')}`;

  return (
    <Tooltip title={description}>
      <Flex
        align="center"
        gap={6}
        aria-label={description}
        data-testid={`project-${area}-owner`}
        style={{ minWidth: 0 }}
      >
        <Avatar
          src={owner.avatar_url || undefined}
          name={owner.name}
          size={26}
          isDarkMode={isDarkMode}
          className="border-0"
        />
        <Typography.Text ellipsis style={{ minWidth: 0 }}>
          {owner.name}
        </Typography.Text>
      </Flex>
    </Tooltip>
  );
};

export default ProjectAreaOwnersCell;
