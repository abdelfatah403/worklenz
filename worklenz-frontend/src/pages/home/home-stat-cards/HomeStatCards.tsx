import React from 'react';
import { useTranslation } from 'react-i18next';
import { useGetTaskStatsQuery } from '@/api/home-page/home-page.api.service';
import { useAppSelector } from '@/hooks/useAppSelector';
import { Tooltip } from '@/shared/antd-imports';
import type { HomePeriod } from '../HomeOverviewView';
import { HOME_TIME_ZONE } from '../home-widgets/homeDates';

interface HomeStat {
  key: string;
  value: number;
  label: string;
  /** What is counted, shown on hover and on keyboard focus. */
  tooltip: string;
  tone?: 'good' | 'bad';
}

/** The numbers beside the greeting: due, overdue and completed. */
const HomeStatCards: React.FC<{ period: HomePeriod }> = ({ period }) => {
  const { t } = useTranslation('home');
  const groupBy = useAppSelector(state => state.homePageReducer.homeTasksConfig.tasks_group_by);
  const { data: statsData } = useGetTaskStatsQuery({ group_by: groupBy, time_zone: HOME_TIME_ZONE });

  const stats = statsData?.body;
  const isToday = period === 'today';
  const overdue = stats?.overdue ?? 0;
  const periodWord = isToday ? 'today' : 'this week';

  const items: HomeStat[] = [
    {
      key: 'due',
      value: (isToday ? stats?.today : stats?.week) ?? 0,
      label: isToday
        ? t('statCards.dueToday', { defaultValue: 'due today' })
        : t('statCards.dueThisWeek', { defaultValue: 'due this week' }),
      tooltip: t('statCards.tasksTooltip', { periodWord, defaultValue: 'Open tasks with a deadline {{periodWord}}.' }),
    },
    {
      key: 'overdue',
      value: overdue,
      label: t('statCards.overdueShort', { defaultValue: 'overdue' }),
      tooltip: t('statCards.overdueTooltip', { defaultValue: 'Open tasks past their deadline.' }),
      tone: stats && (overdue > 0 ? 'bad' : 'good'),
    },
    {
      key: 'completed',
      value: (isToday ? stats?.completed_today : stats?.completed_week) ?? 0,
      label: t('statCards.completedShort', { defaultValue: 'completed' }),
      tooltip: t('statCards.completedTooltip', { periodWord, defaultValue: 'Tasks completed {{periodWord}}.' }),
    },
  ];

  return (
    <dl className="home-stats">
      {items.map(item => (
        <Tooltip key={item.key} title={item.tooltip} placement="bottom" trigger={['hover', 'focus']}>
          <div className={`home-stats__item${item.tone ? ` is-${item.tone}` : ''}`} tabIndex={0}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        </Tooltip>
      ))}
    </dl>
  );
};

export default HomeStatCards;
