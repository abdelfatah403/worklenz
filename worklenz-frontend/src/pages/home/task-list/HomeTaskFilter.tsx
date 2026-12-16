import React from 'react';
import { ListFilter } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Flex, Popover, Select, Typography } from '@/shared/antd-imports';

export interface HomeTaskFilterOption {
  value: string;
  label: string;
}

interface HomeTaskFilterProps {
  projects: HomeTaskFilterOption[];
  priorities: HomeTaskFilterOption[];
  selectedProjectIds: string[];
  selectedPriorityIds: string[];
  onProjectsChange: (ids: string[]) => void;
  onPrioritiesChange: (ids: string[]) => void;
}

/** Narrows the Priorities list to some projects or priorities. A dot marks that it is narrowed. */
export const HomeTaskFilter: React.FC<HomeTaskFilterProps> = ({
  projects,
  priorities,
  selectedProjectIds,
  selectedPriorityIds,
  onProjectsChange,
  onPrioritiesChange,
}) => {
  const { t } = useTranslation('home');
  const isActive = selectedProjectIds.length > 0 || selectedPriorityIds.length > 0;
  const label = t('tasks.filter', { defaultValue: 'Filter' });

  const renderSelect = (
    title: string,
    options: HomeTaskFilterOption[],
    value: string[],
    onChange: (ids: string[]) => void
  ) => (
    <label>
      <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 4 }}>
        {title}
      </Typography.Text>
      <Select
        mode="multiple"
        allowClear
        optionFilterProp="label"
        maxTagCount="responsive"
        style={{ width: '100%' }}
        aria-label={title}
        options={options}
        value={value}
        onChange={onChange}
      />
    </label>
  );

  const content = (
    <Flex vertical gap={12} style={{ width: 260 }}>
      {renderSelect(t('tasks.project', { defaultValue: 'Project' }), projects, selectedProjectIds, onProjectsChange)}
      {renderSelect(t('tasks.priority', { defaultValue: 'Priority' }), priorities, selectedPriorityIds, onPrioritiesChange)}
      {isActive && (
        <Button
          type="link"
          size="small"
          style={{ alignSelf: 'flex-start', padding: 0 }}
          onClick={() => {
            onProjectsChange([]);
            onPrioritiesChange([]);
          }}
        >
          {t('myTasksView.clearFilters', { defaultValue: 'Clear filters' })}
        </Button>
      )}
    </Flex>
  );

  return (
    <Popover content={content} trigger="click" placement="bottomRight" arrow={false}>
      <Button
        type="text"
        size="small"
        aria-label={label}
        title={label}
        icon={
          <Badge dot={isActive} color="blue" offset={[-1, 2]}>
            <ListFilter size={17} aria-hidden style={{ display: 'block', color: 'var(--home-muted)' }} />
          </Badge>
        }
      />
    </Popover>
  );
};
