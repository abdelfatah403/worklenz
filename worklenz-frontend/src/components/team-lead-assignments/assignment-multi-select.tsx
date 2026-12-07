import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReloadOutlined } from '@ant-design/icons';

import {
  Alert,
  Button,
  Empty,
  Flex,
  Select,
  Skeleton,
  Typography,
  message,
} from '@/shared/antd-imports';
import logger from '@/utils/errorLogger';

export interface IAssignmentOption {
  id: string;
  label: string;
  /** Secondary text used for searching (e.g. an email address). */
  searchText?: string;
  assigned: boolean;
}

interface AssignmentMultiSelectProps {
  title: string;
  description: string;
  placeholder: string;
  emptyText: string;
  /** Accessible name of the select (the visible title is not a label element). */
  ariaLabel: string;
  disabled?: boolean;
  load: () => Promise<IAssignmentOption[]>;
  save: (selectedIds: string[]) => Promise<void>;
}

const sameSelection = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every(id => b.includes(id));

/**
 * Multi-select of the items assigned to something (Team Leads of a project, or projects of a Team Lead)
 * with its own Save button. Handles loading, empty, error and unsaved-changes states.
 */
export const AssignmentMultiSelect: React.FC<AssignmentMultiSelectProps> = ({
  title,
  description,
  placeholder,
  emptyText,
  ariaLabel,
  disabled = false,
  load,
  save,
}) => {
  const { t } = useTranslation('team-lead-assignments');
  const [options, setOptions] = useState<IAssignmentOption[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [hasError, setHasError] = useState(false);

  const fetchOptions = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    try {
      const loaded = await load();
      const assigned = loaded.filter(option => option.assigned).map(option => option.id);
      setOptions(loaded);
      setSavedIds(assigned);
      setSelectedIds(assigned);
    } catch (error) {
      logger.error('Failed to load Team Lead assignments', error);
      setHasError(true);
    } finally {
      setIsLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void fetchOptions();
  }, [fetchOptions]);

  const selectOptions = useMemo(
    () =>
      options.map(option => ({
        value: option.id,
        label: option.label,
        searchText: `${option.label} ${option.searchText ?? ''}`.toLowerCase(),
      })),
    [options]
  );

  const isDirty = !sameSelection(selectedIds, savedIds);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await save(selectedIds);
      setSavedIds(selectedIds);
      message.success(t('saved', { defaultValue: 'Assignments updated' }));
    } catch (error) {
      logger.error('Failed to save Team Lead assignments', error);
      message.error(
        t('saveError', { defaultValue: 'Could not update the assignments. Please try again.' })
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Flex vertical gap={12}>
      <div>
        <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 4 }}>
          {title}
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
          {description}
        </Typography.Paragraph>
      </div>

      {isLoading ? (
        <Skeleton active paragraph={{ rows: 2 }} title={false} />
      ) : hasError ? (
        <Alert
          type="error"
          showIcon
          message={t('loadError', { defaultValue: 'Could not load the assignments.' })}
          action={
            <Button size="small" icon={<ReloadOutlined />} onClick={() => void fetchOptions()}>
              {t('retry', { defaultValue: 'Retry' })}
            </Button>
          }
        />
      ) : options.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
      ) : (
        <>
          <Select
            mode="multiple"
            allowClear
            showSearch
            value={selectedIds}
            options={selectOptions}
            placeholder={placeholder}
            aria-label={ariaLabel}
            disabled={disabled || isSaving}
            onChange={(values: string[]) => setSelectedIds(values)}
            filterOption={(input, option) =>
              String(option?.searchText ?? '').includes(input.trim().toLowerCase())
            }
            optionFilterProp="label"
            maxTagCount="responsive"
            style={{ width: '100%' }}
          />
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('selectedCount', {
                defaultValue: '{{count}} selected',
                count: selectedIds.length,
              })}
            </Typography.Text>
            <Flex gap={8}>
              <Button
                disabled={!isDirty || isSaving}
                onClick={() => setSelectedIds(savedIds)}
              >
                {t('reset', { defaultValue: 'Reset' })}
              </Button>
              <Button
                type="primary"
                loading={isSaving}
                disabled={disabled || !isDirty}
                onClick={() => void handleSave()}
              >
                {t('save', { defaultValue: 'Save' })}
              </Button>
            </Flex>
          </Flex>
        </>
      )}
    </Flex>
  );
};
