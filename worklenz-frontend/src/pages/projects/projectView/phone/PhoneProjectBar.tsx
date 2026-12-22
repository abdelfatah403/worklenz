import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, MoreHorizontal, Search } from 'lucide-react';
import MobileSheet from '@/components/mobile-nav/MobileSheet';
import { PHONE_SEARCH_EVENT } from '@/components/task-list-v2/phone/phone-events';
import './phone-project-bar.css';

export interface PhoneProjectAction {
  key: string;
  icon: React.ReactNode;
  label: string;
  /** Opens a link in a new tab instead of running `onClick`. */
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
}

interface PhoneProjectBarProps {
  name: string;
  status?: string;
  statusColor: string;
  dueDate?: string;
  donePercent: number;
  actions: PhoneProjectAction[];
  showSearch: boolean;
  onBack: () => void;
}

/** Phones: the project page's only bar. It takes the place of the app header and the project card. */
const PhoneProjectBar: React.FC<PhoneProjectBarProps> = ({
  name,
  status,
  statusColor,
  dueDate,
  donePercent,
  actions,
  showSearch,
  onBack,
}) => {
  const { t } = useTranslation('project-view/project-view-header');
  const { t: tPhone } = useTranslation('phone-task-list');
  const [menuOpen, setMenuOpen] = useState(false);
  const due = dueDate ? tPhone('dueOn', { defaultValue: 'due {{date}}', date: dueDate }) : null;
  const done = t('percentDone', { percent: donePercent, defaultValue: '{{percent}}% done' });
  const moreLabel = t('moreActions', { defaultValue: 'More actions' });

  return (
    <header className="phone-project-bar">
      <div className="phone-project-bar__row">
        <button
          type="button"
          onClick={onBack}
          aria-label={t('navigateBackTooltip', { defaultValue: 'Go back to projects list' })}
        >
          <ChevronLeft size={22} />
        </button>
        <div className="phone-project-bar__title">
          <h1>{name}</h1>
          <p>
            {status && <i style={{ background: statusColor }} aria-hidden />}
            <span>{[status, due, done].filter(Boolean).join(', ')}</span>
          </p>
        </div>
        {showSearch && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(PHONE_SEARCH_EVENT))}
            aria-label={tPhone('searchTasks', { defaultValue: 'Search tasks' })}
          >
            <Search size={20} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label={moreLabel}
          aria-haspopup="dialog"
        >
          <MoreHorizontal size={20} />
        </button>
      </div>
      <MobileSheet open={menuOpen} title={name} onClose={() => setMenuOpen(false)}>
        {actions.map(action =>
          action.href ? (
            <a
              key={action.key}
              className="mobile-nav-sheet__row"
              href={action.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMenuOpen(false)}
            >
              {action.icon}
              <span className="mobile-nav-sheet__label">{action.label}</span>
            </a>
          ) : (
            <button
              key={action.key}
              type="button"
              className="mobile-nav-sheet__row"
              disabled={action.disabled}
              onClick={() => {
                setMenuOpen(false);
                action.onClick?.();
              }}
            >
              {action.icon}
              <span className="mobile-nav-sheet__label">{action.label}</span>
            </button>
          )
        )}
      </MobileSheet>
    </header>
  );
};

export default PhoneProjectBar;
