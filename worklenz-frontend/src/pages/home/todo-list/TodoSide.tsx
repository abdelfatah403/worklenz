import React, { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { Bell, CalendarDays, Flame, Hash, Plus, Repeat, Star, Sun } from 'lucide-react';

import type { IPersonalTodo } from '@/types/home/personal-todos.types';
import { todoDayLabel, todoTimeLabel } from './todo-format';

interface TodoSideProps {
  plan: IPersonalTodo[];
  dueTasksToday: number;
  upcoming: IPersonalTodo[];
  doneCount: number;
  openCount: number;
  overdueCount: number;
  streak: number;
  leftovers: IPersonalTodo[];
  flash: boolean;
  onAddToToday: (todo: IPersonalTodo) => void;
  onShowTasks: () => void;
  onMoveLeftovers: () => void;
  onOpen: (todo: IPersonalTodo) => void;
  /** No to-dos yet: show how the add box works instead of empty numbers. */
  isEmpty?: boolean;
}

/** The column beside the list: Plan my day, reminders coming up, and the week. */
const TodoSide = forwardRef<HTMLDivElement, TodoSideProps>(
  (
    {
      plan,
      dueTasksToday,
      upcoming,
      doneCount,
      openCount,
      overdueCount,
      streak,
      leftovers,
      flash,
      onAddToToday,
      onShowTasks,
      onMoveLeftovers,
      onOpen,
      isEmpty,
    },
    planRef
  ) => {
    const { t } = useTranslation('home');
    const today = dayjs().format('YYYY-MM-DD');

    return (
      <aside className="todo-side">
        <section
          ref={planRef}
          className={`home-panel todo-side__card${flash ? ' is-flash' : ''}`}
          aria-labelledby="todo-plan-title"
        >
          <h3 id="todo-plan-title" className="todo-side__title">
            <Sun size={16} /> {t('todoPage.planMyDay')}
          </h3>
          {plan.length || dueTasksToday ? (
            <>
              <p className="todo-side__lead">{t('todoPage.planLead')}</p>
              {plan.map(todo => {
                const late = !!todo.due_date && todo.due_date < today;
                return (
                  <div key={todo.id} className="todo-side__item">
                    <button type="button" className="todo-side__name" onClick={() => onOpen(todo)}>
                      {todo.name}
                      <small className={late ? 'is-late' : ''}>
                        {late ? t('todoPage.groups.overdue') : todoDayLabel(todo.due_date, t)}
                      </small>
                    </button>
                    <button
                      type="button"
                      className="todo-side__act"
                      onClick={() => onAddToToday(todo)}
                    >
                      <Plus size={13} /> {t('todoPage.today')}
                    </button>
                  </div>
                );
              })}
              {dueTasksToday ? (
                <div className="todo-side__item">
                  <span className="todo-side__name">
                    {t('todoPage.tasksDueToday', { count: dueTasksToday })}
                  </span>
                  <button type="button" className="todo-side__act" onClick={onShowTasks}>
                    {t('todoPage.show')}
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <p className="todo-side__lead">{t('todoPage.planEmpty')}</p>
          )}
        </section>

        {upcoming.length ? (
          <section className="home-panel todo-side__card" aria-labelledby="todo-upcoming-title">
            <h3 id="todo-upcoming-title" className="todo-side__title">
              <Bell size={16} /> {t('todoPage.comingUp')}
            </h3>
            {upcoming.map(todo => (
              <div key={todo.id} className="todo-side__item">
                <button type="button" className="todo-side__name" onClick={() => onOpen(todo)}>
                  {todo.name}
                </button>
                <small className="todo-side__when">
                  {todoDayLabel(dayjs(todo.remind_at).format('YYYY-MM-DD'), t)}{' '}
                  {todoTimeLabel(todo.remind_at)}
                </small>
              </div>
            ))}
          </section>
        ) : null}

        {isEmpty ? (
          <section className="home-panel todo-side__card" aria-labelledby="todo-how-title">
            <h3 id="todo-how-title" className="todo-side__title">
              {t('todoPage.howTitle')}
            </h3>
            {[
              {
                icon: <CalendarDays size={14} />,
                token: 'fri at 9am',
                key: 'howDay',
                kind: 'date',
              },
              { icon: <Hash size={14} />, token: '#finance', key: 'howList', kind: 'list' },
              { icon: <Repeat size={14} />, token: 'every week', key: 'howRepeat', kind: 'repeat' },
              { icon: <Star size={14} />, token: '!', key: 'howImportant', kind: 'important' },
            ].map(row => (
              <div key={row.key} className="todo-side__how">
                <span className={`todo-add__pill todo-add__pill--${row.kind}`}>
                  {row.icon}
                  {row.token}
                </span>
                <span>{t(`todoPage.${row.key}`)}</span>
              </div>
            ))}
          </section>
        ) : null}

        {isEmpty ? null : (
          <section className="home-panel todo-side__card" aria-labelledby="todo-week-title">
            <h3 id="todo-week-title" className="todo-side__title">
              {t('todoPage.thisWeek')}
            </h3>
            <div className="todo-side__stats">
              <div>
                <b>{doneCount}</b>
                {t('todoPage.statDone')}
              </div>
              <div>
                <b>{openCount}</b>
                {t('todoPage.statToDo')}
              </div>
              <div className={overdueCount ? 'is-late' : ''}>
                <b>{overdueCount}</b>
                {t('todoPage.groups.overdue')}
              </div>
            </div>
            {streak > 1 ? (
              <div className="todo-side__streak">
                <Flame size={15} /> {t('todoPage.streak', { count: streak })}
              </div>
            ) : null}
            {leftovers.length ? (
              <div className="todo-side__carry">
                <span>{t('todoPage.leftFromLastWeek', { count: leftovers.length })}</span>
                <button type="button" onClick={onMoveLeftovers}>
                  {t('todoPage.moveToToday')}
                </button>
              </div>
            ) : null}
          </section>
        )}
      </aside>
    );
  }
);

TodoSide.displayName = 'TodoSide';

export default TodoSide;
