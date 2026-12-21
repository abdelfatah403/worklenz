import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ListFilter, Plus, Search, X } from 'lucide-react';

import { Dropdown, Input } from '@/shared/antd-imports';

import {
  PROJECT_FILTERS,
  ProjectFilterOption,
  ProjectFilterOptions,
  ProjectFilterParam,
} from './project-list.constants';

/** Above this many choices the menu gets a search box. */
const SEARCH_FROM = 8;
/** How many chosen names the chip spells out before "+N". */
const NAMES_SHOWN = 2;

interface FilterChipProps {
  label: string;
  options: ProjectFilterOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
}

const FilterChip: React.FC<FilterChipProps> = ({ label, options, selected, onChange }) => {
  const { t } = useTranslation('all-project-list');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const chosen = new Set(selected);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter(option => option.text.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const toggle = (value: string) =>
    onChange(chosen.has(value) ? selected.filter(id => id !== value) : [...selected, value]);

  const names = options.filter(option => chosen.has(option.value)).map(option => option.text);
  const summary =
    names.length > NAMES_SHOWN
      ? `${names.slice(0, NAMES_SHOWN).join(', ')} +${names.length - NAMES_SHOWN}`
      : names.join(', ');
  const active = selected.length > 0;

  const menu = (
    <div
      className="project-filter-menu"
      role="listbox"
      aria-multiselectable
      aria-label={label}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          setOpen(false);
          setQuery('');
        }
      }}
    >
      {options.length > SEARCH_FROM && (
        <Input
          size="small"
          autoFocus
          allowClear
          prefix={<Search size={13} aria-hidden />}
          placeholder={t('filterSearch', { defaultValue: 'Search' })}
          value={query}
          onChange={event => setQuery(event.target.value)}
          className="project-filter-menu__search"
        />
      )}
      <div className="project-filter-menu__list">
        {shown.map(option => {
          const isOn = chosen.has(option.value);
          return (
            <button
              type="button"
              key={option.value}
              role="option"
              aria-selected={isOn}
              className={`project-filter-menu__item${isOn ? ' is-on' : ''}`}
              onClick={() => toggle(option.value)}
            >
              <span className="project-filter-menu__check" aria-hidden>
                {isOn && <Check size={12} strokeWidth={3} />}
              </span>
              <span className="project-filter-menu__label">{option.label ?? option.text}</span>
            </button>
          );
        })}
        {shown.length === 0 && (
          <div className="project-filter-menu__empty">
            {t('filterNoMatches', { defaultValue: 'Nothing found' })}
          </div>
        )}
      </div>
      {active && (
        <button type="button" className="project-filter-menu__clear" onClick={() => onChange([])}>
          {t('filterClearOne', { defaultValue: 'Clear selection' })}
        </button>
      )}
    </div>
  );

  return (
    <Dropdown
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (!next) setQuery('');
      }}
      trigger={['click']}
      placement="bottomLeft"
      popupRender={() => menu}
    >
      <span
        className={`project-filter-chip${active ? ' is-active' : ''}`}
        onKeyDown={event => {
          if (event.key === 'Escape' && open) {
            setOpen(false);
            setQuery('');
          }
        }}
      >
        <button type="button" className="project-filter-chip__open" aria-haspopup="listbox">
          {active ? <ListFilter size={13} aria-hidden /> : <Plus size={13} aria-hidden />}
          {active ? `${label}: ${summary}` : label}
        </button>
        {active && (
          <button
            type="button"
            className="project-filter-chip__remove"
            aria-label={t('filterRemove', { defaultValue: 'Remove {{name}} filter', name: label })}
            onClick={event => {
              event.stopPropagation();
              onChange([]);
            }}
          >
            <X size={12} aria-hidden />
          </button>
        )}
      </span>
    </Dropdown>
  );
};

interface ProjectFilterChipsProps {
  options: ProjectFilterOptions;
  values: Record<ProjectFilterParam, string[]>;
  onChange: (param: ProjectFilterParam, ids: string[]) => void;
  onClearAll: () => void;
}

/** Status, Project type, Priority, Category and Client filters, as chips above the table. */
const ProjectFilterChipsComponent: React.FC<ProjectFilterChipsProps> = ({
  options,
  values,
  onChange,
  onClearAll,
}) => {
  const { t } = useTranslation('all-project-list');
  const anyActive = PROJECT_FILTERS.some(({ param }) => values[param].length > 0);

  return (
    <div className="project-filter-chips">
      {PROJECT_FILTERS.map(({ param, labelKey, defaultLabel }) => (
        <FilterChip
          key={param}
          label={t(labelKey, { defaultValue: defaultLabel })}
          options={options[param]}
          selected={values[param]}
          onChange={ids => onChange(param, ids)}
        />
      ))}
      {anyActive && (
        <button type="button" className="project-filter-chips__clear" onClick={onClearAll}>
          {t('clearFilters', { defaultValue: 'Clear filters' })}
        </button>
      )}
    </div>
  );
};

export const ProjectFilterChips = React.memo(ProjectFilterChipsComponent);
ProjectFilterChips.displayName = 'ProjectFilterChips';
