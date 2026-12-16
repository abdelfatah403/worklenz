import React from 'react';
import { ListFilter } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Flex, Popover, Select, Typography } from '@/shared/antd-imports';

export interface HomeTaskFilterOption {
  value: string;
  label: string;
}

export interface HomeTaskFilterField {
  title: string;
  options: HomeTaskFilterOption[];
  value: string[];
  onChange: (values: string[]) => void;
}

interface HomeTaskFilterProps {
  fields: HomeTaskFilterField[];
}

/** Narrows a list of tasks, by project or priority for example. A dot marks that it is narrowed. */
export const HomeTaskFilter: React.FC<HomeTaskFilterProps> = ({ fields }) => {
  const { t } = useTranslation('home');
  const isActive = fields.some(field => field.value.length > 0);
  const label = t('tasks.filter', { defaultValue: 'Filter' });

  const content = (
    <Flex vertical gap={12} style={{ width: 260 }}>
      {fields.map(({ title, options, value, onChange }) => (
        <label key={title}>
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
      ))}
      {isActive && (
        <Button
          type="link"
          size="small"
          style={{ alignSelf: 'flex-start', padding: 0 }}
          onClick={() => fields.forEach(field => field.onChange([]))}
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
