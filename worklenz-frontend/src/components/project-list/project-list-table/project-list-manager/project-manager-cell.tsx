import React from 'react';
import { Flex } from '@/shared/antd-imports';
import { Avatar } from '@/components';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';

interface ProjectManagerCellProps {
  record: Pick<IProjectViewModel, 'project_manager'>;
  isDarkMode?: boolean;
}

/**
 * Projects list "Project Manager" cell: the manager's photo (only when they have one) next to their
 * name; "—" when the project has no manager.
 */
export const ProjectManagerCell: React.FC<ProjectManagerCellProps> = ({
  record,
  isDarkMode = false,
}) => {
  const manager = record.project_manager;
  const name = manager?.name?.trim();
  if (!name) return <span>—</span>;

  const avatarUrl = manager?.avatar_url?.trim();

  return (
    <Flex align="center" gap={8} data-testid="project-manager">
      {avatarUrl && (
        // Decorative: the name is right next to it.
        <span aria-hidden="true" style={{ display: 'inline-flex', flex: 'none' }}>
          <Avatar src={avatarUrl} name={name} size={24} isDarkMode={isDarkMode} className="border-0" />
        </span>
      )}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {name}
      </span>
    </Flex>
  );
};

export default ProjectManagerCell;
