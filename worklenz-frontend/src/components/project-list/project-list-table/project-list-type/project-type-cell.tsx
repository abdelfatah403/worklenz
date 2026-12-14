import { Tooltip } from '@/shared/antd-imports';
import { TFunction } from 'i18next';
import { ProjectTypeLabel } from '@/components/project-type/project-type-label';
import { getProjectTypeDefinition } from '@/lib/project/project-types';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';

interface ProjectTypeCellProps {
  record: IProjectViewModel;
  t: TFunction;
}

export const ProjectTypeCell: React.FC<ProjectTypeCellProps> = ({ record, t }) => {
  // An unknown or missing type is a General project.
  const definition =
    getProjectTypeDefinition(record.project_type) ?? getProjectTypeDefinition('general')!;
  const isSoftware = isSoftwareProjectType(record.project_type);

  // General / Software keep their long names and hints; real-estate types are just their name.
  if (definition.color) {
    return (
      <span style={{ fontSize: 12 }}>
        <ProjectTypeLabel definition={definition} t={t} />
      </span>
    );
  }

  const label = isSoftware
    ? t('projectTypeSoftware', { defaultValue: 'Software Project' })
    : t('projectTypeGeneral', { defaultValue: 'General Project' });
  const tooltip = isSoftware
    ? t('projectTypeSoftwareTooltip', {
        defaultValue: 'Software project — issues, backlog, and sprints',
      })
    : t('projectTypeGeneralTooltip', {
        defaultValue: 'General project — tasks, phases, and boards',
      });

  return (
    <Tooltip title={tooltip}>
      <span style={{ fontSize: 12 }}>
        <ProjectTypeLabel definition={definition} t={t} label={label} />
      </span>
    </Tooltip>
  );
};
