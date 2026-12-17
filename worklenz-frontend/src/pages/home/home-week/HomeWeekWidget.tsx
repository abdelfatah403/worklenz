import React, { useMemo, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGetHomeWeekQuery } from '@/api/home-page/home-page.api.service';
import { Button } from '@/shared/antd-imports';
import type { IHomeWeekTask } from '@/types/home/home-page.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { HomeWidgetCard, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { formatDateRange, HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { StatusRing } from '../home-widgets/StatusRing';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';

/** Tasks shown under one day before the rest fold into "+3 more". */
const DAY_LIMIT = 4;
/** Dots shown under one day of the narrow strip. */
const DOT_LIMIT = 4;
const DAYS_IN_WEEK = 7;

interface WeekDay {
  key: string;
  date: Dayjs;
  position: 'past' | 'today' | 'future';
  tasks: IHomeWeekTask[];
}

const buildDays = (start: string, tasks: IHomeWeekTask[], language: string): WeekDay[] => {
  const today = dayjs().format('YYYY-MM-DD');
  return Array.from({ length: DAYS_IN_WEEK }, (_, index) => {
    const date = dayjs(start).locale(language).add(index, 'day');
    const key = date.format('YYYY-MM-DD');
    return {
      key,
      date,
      position: key === today ? 'today' : key < today ? 'past' : 'future',
      tasks: tasks.filter(task => task.day === key),
    };
  });
};

const projectColor = (task: IHomeWeekTask) =>
  ({ '--project': task.project_color || 'var(--home-accent)' }) as React.CSSProperties;

/**
 * The user's week: what is due each day and, on the days gone by, what got finished. Where it is
 * too narrow for seven columns it becomes a strip of days, and a day is tapped to see its tasks.
 */
const HomeWeekWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const [offset, setOffset] = useState(0);
  const [isExpanded, setIsExpanded] = useState(false);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const openTask = useOpenHomeTask();

  // While another week loads, `data` still holds the last one, so the board never goes blank.
  const { data, isError, isFetching, refetch } = useGetHomeWeekQuery(
    { offset, time_zone: HOME_TIME_ZONE },
    { refetchOnMountOrArgChange: 30 }
  );
  const week = data?.body;
  const language = dayjs.locale();
  const days = useMemo(() => (week ? buildDays(week.start, week.tasks, language) : []), [week, language]);
  const selectedDay = days.find(day => day.key === openDay);

  const goTo = (next: number) => {
    setOffset(next);
    setIsExpanded(false);
    setOpenDay(null);
  };

  const renderTask = (task: IHomeWeekTask, position: WeekDay['position']) => {
    const name = decodeHtmlEntities(task.name);
    const state = task.is_done ? ' is-done' : position === 'past' ? ' is-late' : '';
    return (
      <button
        key={task.id}
        type="button"
        className={`home-week__task${state}`}
        style={projectColor(task)}
        title={[name, decodeHtmlEntities(task.project_name ?? '')].filter(Boolean).join('\n')}
        onClick={() => openTask(task.id, task.project_id)}
      >
        {task.is_done && <StatusRing state="done" size={14} />}
        <span>{name}</span>
      </button>
    );
  };

  const weekNav = (
    <>
      {offset !== 0 && (
        <Button type="link" size="small" onClick={() => goTo(0)}>
          {t('greeting.thisWeek', { defaultValue: 'This Week' })}
        </Button>
      )}
      <Button
        type="text"
        size="small"
        icon={<ChevronLeft size={18} aria-hidden />}
        aria-label={t('week.previous', { defaultValue: 'Previous week' })}
        onClick={() => goTo(offset - 1)}
      />
      <Button
        type="text"
        size="small"
        icon={<ChevronRight size={18} aria-hidden />}
        aria-label={t('week.next', { defaultValue: 'Next week' })}
        onClick={() => goTo(offset + 1)}
      />
    </>
  );

  return (
    <HomeWidgetCard
      className="home-week"
      title={t('week.title', { defaultValue: 'Your week' })}
      subtitle={week && formatDateRange(dayjs(week.start), dayjs(week.end))}
      extra={weekNav}
    >
      {!week && !isError && <WidgetLoading shape="days" />}
      {!week && isError && <WidgetError onRetry={refetch} />}
      {week && (
        <div {...{ [WIDGET_DATA_ATTRIBUTE]: '' }} aria-busy={isFetching}>
          <div className="home-week__days">
            {days.map(day => {
              // One over the limit is shown rather than folded: "+1 more" takes the same room.
              const isFolded = !isExpanded && day.tasks.length > DAY_LIMIT + 1;
              const shown = isFolded ? day.tasks.slice(0, DAY_LIMIT) : day.tasks;
              return (
                <div key={day.key} className={`home-week__day is-${day.position}`}>
                  <div className="home-week__date">
                    {day.date.format('ddd')}
                    <b>{day.date.date()}</b>
                  </div>
                  {shown.map(task => renderTask(task, day.position))}
                  {isFolded && (
                    <button type="button" className="home-week__more" onClick={() => setIsExpanded(true)}>
                      {t('week.more', { defaultValue: '+{{number}} more', number: day.tasks.length - shown.length })}
                    </button>
                  )}
                  {day.tasks.length === 0 && day.position !== 'past' && (
                    <div className="home-week__free">{t('week.free', { defaultValue: 'Free' })}</div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="home-week__strip">
            {days.map(day => (
              <button
                key={day.key}
                type="button"
                className={`is-${day.position}${day.key === openDay ? ' is-open' : ''}`}
                aria-expanded={day.key === openDay}
                aria-label={`${day.date.format('dddd D')}: ${t('week.taskCount', {
                  defaultValue: '{{count}} tasks',
                  count: day.tasks.length,
                })}`}
                disabled={day.tasks.length === 0}
                onClick={() => setOpenDay(day.key === openDay ? null : day.key)}
              >
                <small>{day.date.format('ddd')}</small>
                <b>{day.date.date()}</b>
                <span>
                  {day.tasks.slice(0, DOT_LIMIT).map(task => (
                    <i key={task.id} className={task.is_done ? 'is-done' : undefined} style={projectColor(task)} />
                  ))}
                </span>
              </button>
            ))}
          </div>
          {selectedDay && (
            <div className="home-week__open">{selectedDay.tasks.map(task => renderTask(task, selectedDay.position))}</div>
          )}
        </div>
      )}
    </HomeWidgetCard>
  );
};

export default HomeWeekWidget;
