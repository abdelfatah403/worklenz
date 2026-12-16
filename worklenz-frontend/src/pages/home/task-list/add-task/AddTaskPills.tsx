import React, { useMemo, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { CalendarDays, CalendarX, Check, ChevronDown, ChevronLeft, ChevronRight, Plus, Search, Sun, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import CustomAvatar from '@/components/CustomAvatar';
import { Calendar, Dropdown, Input, Popover } from '@/shared/antd-imports';
import { disablePastTaskDates } from '@/utils/task-date-rules';
import { formatWeekdayDate } from '../../home-widgets/homeDates';
import { PriorityBars } from '../PriorityBars';

/** A small button with a choice in it, opening a panel to change the choice. */
const Pill: React.FC<{
  isOpen: boolean;
  label: string;
  children: React.ReactNode;
}> = ({ isOpen, label, children }) => (
  <button type="button" className={`add-task__pill${isOpen ? ' is-open' : ''}`} aria-label={label} aria-expanded={isOpen}>
    {children}
    <ChevronDown size={14} aria-hidden className="add-task__chevron" />
  </button>
);

const usePanel = () => {
  const [isOpen, setIsOpen] = useState(false);
  return { isOpen, setIsOpen, close: () => setIsOpen(false) };
};

const searchMatches = (text: string | undefined, search: string) =>
  !search.trim() || (text ?? '').toLowerCase().includes(search.trim().toLowerCase());

export interface AddTaskProject {
  id: string;
  name: string;
  color?: string;
}

export const ProjectPill: React.FC<{
  projects: AddTaskProject[];
  value: string | undefined;
  onChange: (id: string) => void;
  onCreateProject: () => void;
}> = ({ projects, value, onChange, onCreateProject }) => {
  const { t } = useTranslation('home');
  const { isOpen, setIsOpen, close } = usePanel();
  const [search, setSearch] = useState('');
  const chosen = projects.find(project => project.id === value);
  const shown = projects.filter(project => searchMatches(project.name, search));
  const label = t('tasks.project', { defaultValue: 'Project' });

  const content = (
    <div className="add-task__panel">
      <Input
        autoFocus
        allowClear
        variant="filled"
        prefix={<Search size={15} aria-hidden />}
        placeholder={t('addTask.searchProjects', { defaultValue: 'Search projects' })}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />
      <ul role="listbox" aria-label={label}>
        {shown.map(project => (
          <li key={project.id}>
            <button
              type="button"
              role="option"
              aria-selected={project.id === value}
              onClick={() => {
                onChange(project.id);
                close();
              }}
            >
              <ProjectTile project={project} />
              <span>{project.name}</span>
              {project.id === value && <Check size={15} aria-hidden className="add-task__check" />}
            </button>
          </li>
        ))}
        {shown.length === 0 && <p>{t('tasks.noProjectsFound', { defaultValue: 'No projects yet' })}</p>}
      </ul>
      <button
        type="button"
        className="add-task__panel-action"
        onClick={() => {
          close();
          onCreateProject();
        }}
      >
        <Plus size={15} aria-hidden />
        {t('tasks.createProject', { defaultValue: 'Create Project' })}
      </button>
    </div>
  );

  return (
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
      overlayClassName="add-task__popover"
    >
      <span>
        <Pill isOpen={isOpen} label={label}>
          {chosen ? <ProjectTile project={chosen} /> : null}
          <span className="add-task__pill-text">
            {chosen?.name ?? t('addTask.chooseProject', { defaultValue: 'Choose a project' })}
          </span>
        </Pill>
      </span>
    </Popover>
  );
};

const ProjectTile: React.FC<{ project: AddTaskProject }> = ({ project }) => (
  <i aria-hidden className="home-tile" style={{ '--project': project.color || '#1677ff' } as React.CSSProperties}>
    {project.name.trim().charAt(0).toUpperCase()}
  </i>
);

/** "Today", "Tomorrow" or "Fri, Dec 18". */
export const formatDeadline = (date: Dayjs, t: (key: string, options: { defaultValue: string }) => string) => {
  const days = date.startOf('day').diff(dayjs().startOf('day'), 'day');
  if (days === 0) return t('tasks.today', { defaultValue: 'Today' });
  if (days === 1) return t('tasks.tomorrow', { defaultValue: 'Tomorrow' });
  return formatWeekdayDate(date);
};

export const DeadlinePill: React.FC<{
  value: Dayjs | null;
  onChange: (date: Dayjs | null) => void;
}> = ({ value, onChange }) => {
  const { t } = useTranslation('home');
  const { isOpen, setIsOpen, close } = usePanel();
  const today = dayjs().startOf('day');
  const nextMonday = today.day() === 0 ? today.add(1, 'day') : today.add(8 - today.day(), 'day');
  const quick: { label: string; date: Dayjs | null; icon: React.ReactNode }[] = [
    { label: t('tasks.today', { defaultValue: 'Today' }), date: today, icon: <Sun size={15} aria-hidden /> },
    { label: t('tasks.tomorrow', { defaultValue: 'Tomorrow' }), date: today.add(1, 'day'), icon: <CalendarDays size={15} aria-hidden /> },
    { label: t('addTask.nextMonday', { defaultValue: 'Next Monday' }), date: nextMonday, icon: <CalendarDays size={15} aria-hidden /> },
    { label: t('addTask.inAWeek', { defaultValue: 'In a week' }), date: today.add(7, 'day'), icon: <CalendarDays size={15} aria-hidden /> },
    { label: t('tasks.noDueDate', { defaultValue: 'No deadline' }), date: null, icon: <CalendarX size={15} aria-hidden /> },
  ];
  const pick = (date: Dayjs | null) => {
    onChange(date);
    close();
  };
  const isSame = (date: Dayjs | null) => (date && value ? date.isSame(value, 'day') : date === value);
  const label = t('tasks.dueDate', { defaultValue: 'Deadline' });

  const content = (
    <div className="add-task__dates">
      <ul aria-label={label}>
        {quick.map(option => (
          <li key={option.label}>
            <button type="button" aria-pressed={isSame(option.date)} onClick={() => pick(option.date)}>
              {option.icon}
              <span>{option.label}</span>
              {option.date && <em>{option.date.locale(dayjs.locale()).format('ddd')}</em>}
            </button>
          </li>
        ))}
      </ul>
      <Calendar
        fullscreen={false}
        value={value ?? today}
        disabledDate={disablePastTaskDates}
        onSelect={(date, { source }) => source === 'date' && pick(date)}
        headerRender={({ value: month, onChange: showMonth }) => (
          <div className="add-task__month">
            <b>{new Intl.DateTimeFormat(dayjs.locale(), { month: 'long', year: 'numeric' }).format(month.toDate())}</b>
            <button
              type="button"
              aria-label={t('addTask.previousMonth', { defaultValue: 'Previous month' })}
              disabled={!month.isAfter(today, 'month')}
              onClick={() => showMonth(month.subtract(1, 'month'))}
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <button
              type="button"
              aria-label={t('addTask.nextMonth', { defaultValue: 'Next month' })}
              onClick={() => showMonth(month.add(1, 'month'))}
            >
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        )}
      />
    </div>
  );

  return (
    <Popover
      open={isOpen}
      onOpenChange={setIsOpen}
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      content={content}
      overlayClassName="add-task__popover"
    >
      <span>
        <Pill isOpen={isOpen} label={label}>
          <CalendarDays size={15} aria-hidden />
          <span className="add-task__pill-text">
            {value ? formatDeadline(value, t) : t('tasks.noDueDate', { defaultValue: 'No deadline' })}
          </span>
        </Pill>
      </span>
    </Popover>
  );
};

export interface AddTaskPriority {
  id: string;
  name: string;
  color?: string;
  value: number;
}

export const PriorityPill: React.FC<{
  priorities: AddTaskPriority[];
  value: string | undefined;
  onChange: (id: string | undefined) => void;
}> = ({ priorities, value, onChange }) => {
  const { t } = useTranslation('home');
  const { isOpen, setIsOpen } = usePanel();
  const chosen = priorities.find(priority => priority.id === value);
  const bars = (priority?: AddTaskPriority) => (
    <span className="add-task__bars" style={{ color: priority?.color }}>
      <PriorityBars level={priority ? priority.value : -1} />
    </span>
  );

  return (
    <Dropdown
      open={isOpen}
      onOpenChange={setIsOpen}
      trigger={['click']}
      placement="bottomLeft"
      menu={{
        selectedKeys: value ? [value] : ['none'],
        items: [
          ...priorities.map(priority => ({ key: priority.id, label: priority.name, icon: bars(priority) })),
          { key: 'none', label: t('myTasksView.noPriority', { defaultValue: 'No priority' }), icon: bars() },
        ],
        onClick: ({ key }) => onChange(key === 'none' ? undefined : key),
      }}
    >
      <span>
        <Pill isOpen={isOpen} label={t('tasks.priority', { defaultValue: 'Priority' })}>
          {bars(chosen)}
          <span className="add-task__pill-text">
            {chosen?.name ?? t('myTasksView.noPriority', { defaultValue: 'No priority' })}
          </span>
        </Pill>
      </span>
    </Dropdown>
  );
};

export interface AddTaskPerson {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
}

export const PeoplePill: React.FC<{
  people: AddTaskPerson[];
  value: string[];
  meId: string | undefined;
  onChange: (ids: string[]) => void;
  /** Offered when the search is an email nobody on the team has. */
  onInvite: (email: string) => void;
  inviteLabel: (email: string) => string;
}> = ({ people, value, meId, onChange, onInvite, inviteLabel }) => {
  const { t } = useTranslation('home');
  const { isOpen, setIsOpen, close } = usePanel();
  const [search, setSearch] = useState('');
  const shownValue = value;
  const chosen = people.filter(person => shownValue.includes(person.id));
  const shown = useMemo(
    () => people.filter(person => searchMatches(person.name, search) || searchMatches(person.email, search)),
    [people, search]
  );
  const email = search.trim();
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const label = t('tasks.assignees', { defaultValue: 'Assignees' });

  const toggle = (id: string) =>
    onChange(shownValue.includes(id) ? shownValue.filter(other => other !== id) : [...shownValue, id]);

  const names = () => {
    if (chosen.length === 0) return t('addTask.assign', { defaultValue: 'Assign' });
    if (chosen.length === 1 && chosen[0].id === meId) return t('addTask.me', { defaultValue: 'Me' });
    const first = chosen.slice(0, 2).map(person => person.name.split(' ')[0]);
    return chosen.length > 2 ? `${first.join(', ')} +${chosen.length - 2}` : first.join(', ');
  };

  const content = (
    <div className="add-task__panel add-task__people">
      <Input
        autoFocus
        allowClear
        variant="filled"
        prefix={<Search size={15} aria-hidden />}
        placeholder={t('addTask.searchPeople', { defaultValue: 'Search people or invite by email' })}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />
      <ul aria-label={label}>
        {shown.map(person => {
          const isChosen = shownValue.includes(person.id);
          return (
            <li key={person.id}>
              <button type="button" role="checkbox" aria-checked={isChosen} onClick={() => toggle(person.id)}>
                <CustomAvatar avatarName={person.name} avatarUrl={person.avatarUrl} size={26} />
                <span>
                  <b>{person.name}</b>
                  {person.email && <small>{person.email}</small>}
                </span>
                <i className={`add-task__box${isChosen ? ' is-checked' : ''}`} aria-hidden>
                  {isChosen && <Check size={13} strokeWidth={3} />}
                </i>
              </button>
            </li>
          );
        })}
        {shown.length === 0 && !isEmail && <p>{t('tasks.noMembersFound', { defaultValue: 'No members found' })}</p>}
      </ul>
      {shown.length === 0 && isEmail && (
        <button
          type="button"
          className="add-task__panel-action"
          onClick={() => {
            close();
            onInvite(email);
          }}
        >
          <UserPlus size={15} aria-hidden />
          {inviteLabel(email)}
        </button>
      )}
    </div>
  );

  return (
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
      overlayClassName="add-task__popover"
    >
      <span>
        <Pill isOpen={isOpen} label={label}>
          {chosen.length === 0 && <UserPlus size={15} aria-hidden />}
          {chosen.length > 0 && (
            <span className="add-task__avatars">
              {chosen.slice(0, 3).map(person => (
                <CustomAvatar key={person.id} avatarName={person.name} avatarUrl={person.avatarUrl} size={20} />
              ))}
            </span>
          )}
          <span className="add-task__pill-text">{names()}</span>
        </Pill>
      </span>
    </Popover>
  );
};
