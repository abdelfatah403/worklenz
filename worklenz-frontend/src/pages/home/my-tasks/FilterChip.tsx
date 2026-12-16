import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Checkbox, Input, Popover } from '@/shared/antd-imports';

export interface FilterOption {
  value: string;
  label: string;
}

/** Past this many choices, the list gets a search box. */
const SEARCH_FROM = 8;

interface FilterChipProps {
  icon: React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
  title: string;
  options: FilterOption[];
  value: string[];
  onChange: (value: string[]) => void;
}

/** One filter, always in view: its name, or what is chosen in it, with a list to tick choices in. */
export const FilterChip: React.FC<FilterChipProps> = ({ icon: Icon, title, options, value, onChange }) => {
  const { t } = useTranslation('home');
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');

  const chosen = options.filter(option => value.includes(option.value));
  const isActive = value.length > 0;
  const summary = chosen.length > 1 ? `${chosen[0].label} +${chosen.length - 1}` : chosen[0]?.label;
  const clearLabel = t('myTasksView.clearFilter', { defaultValue: 'Clear {{name}}', name: title });

  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? options.filter(option => option.label.toLowerCase().includes(query)) : options;
  }, [options, search]);

  const content = (
    <div className="filter-chip__panel">
      {options.length > SEARCH_FROM && (
        <Input
          autoFocus
          allowClear
          size="small"
          variant="filled"
          prefix={<Search size={14} aria-hidden />}
          placeholder={t('myTasksView.searchOptions', { defaultValue: 'Search' })}
          aria-label={t('myTasksView.searchOptions', { defaultValue: 'Search' })}
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
      )}
      {shown.length === 0 ? (
        <p>{t('myTasksView.noOptions', { defaultValue: 'Nothing to choose' })}</p>
      ) : (
        <Checkbox.Group
          aria-label={title}
          value={value}
          options={shown}
          onChange={next => onChange(next as string[])}
        />
      )}
    </div>
  );

  return (
    <span className={`filter-chip${isActive ? ' is-active' : ''}`}>
      <Popover
        open={isOpen}
        onOpenChange={open => {
          setIsOpen(open);
          if (!open) setSearch('');
        }}
        trigger="click"
        placement="bottomLeft"
        arrow={false}
        content={content}
      >
        <button type="button" className="filter-chip__open" aria-expanded={isOpen}>
          <Icon size={15} aria-hidden />
          {isActive ? (
            <>
              {title}: <b>{summary}</b>
            </>
          ) : (
            title
          )}
        </button>
      </Popover>
      {isActive && (
        <button type="button" className="filter-chip__clear" aria-label={clearLabel} title={clearLabel} onClick={() => onChange([])}>
          <X size={13} strokeWidth={2.4} aria-hidden />
        </button>
      )}
    </span>
  );
};
