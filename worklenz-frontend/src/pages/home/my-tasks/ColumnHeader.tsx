import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MyTaskSort, MyTaskSortField } from './myTaskGroups';

interface ColumnHeaderProps {
  sort: MyTaskSort;
  onSortChange: (sort: MyTaskSort) => void;
}

/** The names of the list's columns, laid out like its rows. A click sorts by a column, again reverses it. */
export const ColumnHeader: React.FC<ColumnHeaderProps> = ({ sort, onSortChange }) => {
  const { t } = useTranslation('home');

  const column = (field: MyTaskSortField, label: string, className: string) => {
    const isSorted = sort.field === field;
    const Arrow = !isSorted ? ArrowUpDown : sort.order === 'asc' ? ArrowUp : ArrowDown;
    return (
      <div
        className={`my-tasks__column ${className}${isSorted ? ' is-sorted' : ''}`}
        role="columnheader"
        aria-sort={isSorted ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        <button
          type="button"
          onClick={() => onSortChange({ field, order: isSorted && sort.order === 'asc' ? 'desc' : 'asc' })}
        >
          <span>{label}</span>
          <Arrow size={13} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
    );
  };

  return (
    <div className="home-task my-tasks__columns" role="row">
      <span aria-hidden />
      {column('name', t('myTasksView.columnTask', { defaultValue: 'Task' }), 'home-task__main')}
      <span aria-hidden />
      {column('project_name', t('tasks.project', { defaultValue: 'Project' }), 'home-task__project')}
      <div className="my-tasks__column home-task__people" role="columnheader">
        <span>{t('myTasksView.columnAssignee', { defaultValue: 'Assignee' })}</span>
      </div>
      <div className="my-tasks__column home-task__reporters" role="columnheader">
        <span>{t('myTasksView.columnReporters', { defaultValue: 'Reporters' })}</span>
      </div>
      {column('status', t('tasks.status', { defaultValue: 'Status' }), 'home-task__status')}
      {column('priority', t('tasks.priority', { defaultValue: 'Priority' }), 'home-task__priority')}
      {column('end_date', t('tasks.dueDate', { defaultValue: 'Deadline' }), 'home-task__deadline')}
    </div>
  );
};
