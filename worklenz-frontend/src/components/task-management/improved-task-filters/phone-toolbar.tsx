import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ListTree } from 'lucide-react';
import { Dropdown, MenuProps } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { selectAllTasksArray } from '@/features/task-management/task-management.slice';
import { PHONE_SEARCH_EVENT } from '@/components/task-list-v2/phone/phone-events';
import { SearchFilter } from './search-filter';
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
  const [searchOpen, setSearchOpen] = useState(!!searchValue);
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const toggle = () => {
      setSearchOpen(open => {
        if (open) onSearchChange('');
        return !open;
      });
      window.scrollTo({ top: 0 });
    };
    window.addEventListener(PHONE_SEARCH_EVENT, toggle);
    return () => window.removeEventListener(PHONE_SEARCH_EVENT, toggle);
  }, [onSearchChange]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.querySelector('input')?.focus();
  }, [searchOpen]);

  const archivedLabel = tFilters('showArchivedText', { defaultValue: 'Show archived' });

  return (
    <div className="pt-tools">
      {searchOpen && (
        <div ref={searchRef} className="pt-tools__search">
          <SearchFilter
            variant="inline"
            value={searchValue}
            onChange={onSearchChange}
            placeholder={tFilters('searchTasksShort', { defaultValue: 'Search tasks' })}
            themeClasses={themeClasses}
          />
        </div>
      )}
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
