import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, Check, Settings } from 'lucide-react';
import MobileSheet from '@/components/mobile-nav/MobileSheet';
import { PHONE_BOARD_OPTIONS_EVENT } from '@/components/task-list-v2/phone/phone-events';
import { PhoneSearchBox } from './phone-search-box';
import { FilterOption, ThemeClasses } from './types';

interface PhoneBoardOptionsProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  themeClasses: ThemeClasses;
  groupOptions: FilterOption[];
  groupValue: string;
  onGroupChange: (value: string) => void;
  filters: React.ReactNode;
  manage: { label: React.ReactNode; onClick: () => void } | null;
  showArchived: boolean;
  onToggleArchived: () => void;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  children?: React.ReactNode;
}

/** The board's toolbar on phones: a sheet with grouping, filters and archived tasks. */
export const PhoneBoardOptions: React.FC<PhoneBoardOptionsProps> = ({
  searchValue,
  onSearchChange,
  themeClasses,
  groupOptions,
  groupValue,
  onGroupChange,
  filters,
  manage,
  showArchived,
  onToggleArchived,
  hasActiveFilters,
  onClearFilters,
  children,
}) => {
  const { t } = useTranslation('task-list-filters');
  const { t: tPhone } = useTranslation('phone-task-list');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(PHONE_BOARD_OPTIONS_EVENT, show);
    return () => window.removeEventListener(PHONE_BOARD_OPTIONS_EVENT, show);
  }, []);

  const close = () => setOpen(false);

  return (
    <div className="pb-tools">
      <PhoneSearchBox value={searchValue} onChange={onSearchChange} themeClasses={themeClasses} />
      <MobileSheet
        open={open}
        title={tPhone('boardOptions', { defaultValue: 'Board options' })}
        onClose={close}
      >
        {groupOptions.length > 0 && (
          <>
            <h3 className="mobile-nav-sheet__group">{t('groupByText', { defaultValue: 'Group by' })}</h3>
            {groupOptions.map(option => {
              const active = option.value === groupValue;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`mobile-nav-sheet__row${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) onGroupChange(option.value);
                    close();
                  }}
                >
                  <span className="mobile-nav-sheet__label">{option.label}</span>
                  {active && <Check />}
                </button>
              );
            })}
          </>
        )}
        <div className="pb-tools__filters">
          {filters}
          {hasActiveFilters && (
            <button type="button" className="pb-tools__clear" onClick={onClearFilters}>
              {t('clearAll', { defaultValue: 'Clear all' })}
            </button>
          )}
        </div>
        <button
          type="button"
          className={`mobile-nav-sheet__row${showArchived ? ' is-active' : ''}`}
          aria-pressed={showArchived}
          onClick={() => {
            onToggleArchived();
            close();
          }}
        >
          <Archive />
          <span className="mobile-nav-sheet__label">
            {t('showArchivedText', { defaultValue: 'Show archived' })}
          </span>
          {showArchived && <Check />}
        </button>
        {manage && (
          <button
            type="button"
            className="mobile-nav-sheet__row"
            onClick={() => {
              close();
              manage.onClick();
            }}
          >
            <Settings />
            <span className="mobile-nav-sheet__label">{manage.label}</span>
          </button>
        )}
      </MobileSheet>
      {children}
    </div>
  );
};
