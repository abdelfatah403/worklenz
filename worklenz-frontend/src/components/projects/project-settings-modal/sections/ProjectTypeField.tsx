import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Form, Select } from '@/shared/antd-imports';

import { ProjectTypeLabel, getProjectTypeLabel } from '@/components/project-type/project-type-label';
import { PROJECT_TYPE_DEFINITIONS } from '@/lib/project/project-types';
import type { ProjectType } from '@/types/project/projectViewModel.types';

interface ProjectTypeFieldProps {
  disabled: boolean;
}

/**
 * Types a project can be switched to. Software is left out: a software project has its own settings
 * dialog, and a project cannot become (or stop being) a software project once it exists.
 */
export const EDITABLE_PROJECT_TYPE_DEFINITIONS = PROJECT_TYPE_DEFINITIONS.filter(
  definition => definition.value !== 'software'
);

/** "Project type" selector of the project settings form (existing projects only). */
export const ProjectTypeField = ({ disabled }: ProjectTypeFieldProps) => {
  const { t } = useTranslation('project-drawer');
  // The type names live in the create-project namespace (shared with the project list).
  const { t: tType } = useTranslation('create-project-modal');

  const options = useMemo(
    () =>
      EDITABLE_PROJECT_TYPE_DEFINITIONS.map(definition => ({
        value: definition.value,
        title: getProjectTypeLabel(tType, definition),
        label: <ProjectTypeLabel definition={definition} t={tType} />,
      })),
    [tType]
  );

  return (
    <Form.Item
      name="project_type"
      label={t('projectType', { defaultValue: 'Project type' })}
      extra={t('projectTypeSettingsHint', {
        defaultValue: 'Only labels the project and lets you filter the project list by type.',
      })}
    >
      <Select<ProjectType>
        options={options}
        disabled={disabled}
        optionLabelProp="label"
        optionFilterProp="title"
        showSearch
        aria-label={t('projectType', { defaultValue: 'Project type' })}
        data-testid="project-type-select"
      />
    </Form.Item>
  );
};
