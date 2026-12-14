import { Form, FormInstance, Select } from '@/shared/antd-imports';
import { TFunction } from 'i18next';

import { IProjectStatus } from '@/types/project/projectStatus.types';

import { ProjectStatusLabel } from '@/components/project-status/project-status-label';

interface ProjectStatusSectionProps {
  statuses: IProjectStatus[];
  form: FormInstance;
  t: TFunction;
  disabled: boolean;
}

const ProjectStatusSection = ({ statuses, form, t, disabled }: ProjectStatusSectionProps) => {
  const statusOptions = statuses.map((status, index) => ({
    key: index,
    value: status.id,
    label: (
      <ProjectStatusLabel name={status.name} fallbackColor={status.color_code} />
    ),
  }));

  return (
    <Form.Item name="status_id" label={t('status')}>
      <Select
        options={statusOptions}
        onChange={value => form.setFieldValue('status_id', value)}
        placeholder={t('selectStatus')}
        disabled={disabled}
      />
    </Form.Item>
  );
};

export default ProjectStatusSection;
