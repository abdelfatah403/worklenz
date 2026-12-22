import React from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ListTree } from 'lucide-react';
import { Dropdown, MenuProps } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { selectAllTasksArray } from '@/features/task-management/task-management.slice';
import { PhoneSearchBox } from './phone-search-box';
import { ThemeClasses } from './types';

interface PhoneToolbarProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  themeClasses: ThemeClasses;
  groupMenu: MenuProps;
  groupLabel?: string;
  filters: React.ReactNode;
  sort: React.ReactNode;
  showArchived: boolean;
  onToggleArchived: () => void;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  children?: React.ReactNode;
}

/** The task list's toolbar on phones: one row of pills, and a search box the project bar opens. */
export const PhoneToolbar: React.FC<PhoneToolbarProps> = ({
  searchValue,
  onSearchChange,
  themeClasses,
  groupMenu,
  groupLabel,
  filters,
  sort,
  showArchived,
  onToggleArchived,
  hasActiveFilters,
  onClearFilters,
  children,
}) => {
  const { t } = useTranslation('phone-task-list');
  const { t: tFilters } = useTranslation('task-list-filters');
  const taskCount = useAppSelector(state => selectAllTasksArray(state).length);
  const archivedLabel = tFilters('showArchivedText', { defaultValue: 'Show archived' });

  return (
    <div className="pt-tools">
      <PhoneSearchBox
        value={searchValue}
        onChange={onSearchChange}
        themeClasses={themeClasses}
      />
      <div className="pt-tools__row">
        <Dropdown menu={groupMenu} trigger={['click']} placement="bottomLeft">
          <button
            type="button"
            aria-label={`${tFilters('groupByText', { defaultValue: 'Group by' })}: ${groupLabel ?? ''}`}
          >
            <ListTree size={15} aria-hidden />
            {groupLabel ?? tFilters('groupByText', { defaultValue: 'Group by' })}
          </button>
        </Dropdown>
        {filters}
        {sort}
        <button
          type="button"
          className={`is-icon${showArchived ? ' is-on' : ''}`}
          aria-pressed={showArchived}
          aria-label={archivedLabel}
          title={archivedLabel}
          onClick={onToggleArchived}
        >
          <Archive size={15} aria-hidden />
        </button>
        {hasActiveFilters ? (
          <button type="button" className="pt-tools__clear" onClick={onClearFilters}>
            {tFilters('clearAll', { defaultValue: 'Clear all' })}
          </button>
        ) : (
          <span className="pt-tools__count">
            {t('tasksCount', {
              count: taskCount,
              defaultValue_one: '{{count}} task',
              defaultValue_other: '{{count}} tasks',
              defaultValue: '{{count}} tasks',
            })}
          </span>
        )}
      </div>
      {children}
    </div>
  );
};
