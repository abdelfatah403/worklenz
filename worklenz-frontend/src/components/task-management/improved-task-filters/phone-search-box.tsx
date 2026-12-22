import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PHONE_SEARCH_EVENT } from '@/components/task-list-v2/phone/phone-events';
import { SearchFilter } from './search-filter';
import { ThemeClasses } from './types';

interface PhoneSearchBoxProps {
  value: string;
  onChange: (value: string) => void;
  themeClasses: ThemeClasses;
}

/** Phones: the search box that the project bar's search button opens and closes. */
export const PhoneSearchBox: React.FC<PhoneSearchBoxProps> = ({ value, onChange, themeClasses }) => {
  const { t } = useTranslation('task-list-filters');
  const [open, setOpen] = useState(!!value);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const toggle = () => {
      if (open) onChange('');
      setOpen(!open);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener(PHONE_SEARCH_EVENT, toggle);
    return () => window.removeEventListener(PHONE_SEARCH_EVENT, toggle);
  }, [open, onChange]);

  useEffect(() => {
    if (open) boxRef.current?.querySelector('input')?.focus();
  }, [open]);

  if (!open) return null;
  return (
    <div ref={boxRef} className="pt-tools__search">
      <SearchFilter
        value={value}
        onChange={onChange}
        placeholder={t('searchTasksShort', { defaultValue: 'Search tasks' })}
        themeClasses={themeClasses}
      />
    </div>
  );
};
